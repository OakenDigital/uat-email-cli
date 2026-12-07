export const DEFAULT_BASE_URL = "https://www.uat.email";
export const TOKEN_ENV_VAR = "UAT_EMAIL_TOKEN";
export const BASE_URL_ENV_VAR = "UAT_EMAIL_BASE_URL";

/** Longest single wait the API accepts; longer waits are split into several requests. */
const MAX_WAIT_REQUEST_SECONDS = 60;
/** Used when a 429 has no usable `Retry-After`. */
const DEFAULT_RETRY_AFTER_SECONDS = 5;

interface RequestControl {
  signal?: AbortSignal;
  /** Epoch ms. A 429 whose retry would land at or past this throws `DeadlineReached` instead of sleeping. */
  deadline?: number;
}

class DeadlineReached extends Error {}

export interface Workspace {
  slug: string;
  mail_host: string;
  address_format: string;
  example_address: string;
  plan: string;
  plan_label: string;
  retention_hours: number;
  stored_content: string;
  max_message_bytes: number;
  rate_limit_per_minute: number;
  token_access: string;
}

export interface MessageSummary {
  id: string;
  from: string;
  to: string;
  subject: string;
  received_at: string;
  expires_at: string;
  has_attachments: boolean;
  preview: string;
}

export interface Message extends Omit<MessageSummary, "preview"> {
  raw_mime_bytes: number | null;
  text: string;
  /** http(s) links found in the body, in order, deduplicated. */
  links: string[];
  /** Likely verification codes, best match first. */
  codes: string[];
}

export interface MessageFilters {
  /** Full address for an exact match, or a local-part prefix (e.g. `signup-`). */
  to?: string;
  /** Substring of the sender. */
  from?: string;
  /** Substring of the subject. */
  subject?: string;
  /** Only messages received at or after this time. */
  since?: Date | string;
}

export interface ListMessagesOptions extends MessageFilters {
  /** 1–100, default 20. */
  limit?: number;
}

export interface WaitForMessageOptions extends MessageFilters {
  /** Total time to wait. Default 60 000 ms. */
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface UatEmailOptions {
  /** API token (`uat_…`). Defaults to the `UAT_EMAIL_TOKEN` environment variable. */
  token?: string;
  /** Defaults to `UAT_EMAIL_BASE_URL` or https://www.uat.email. */
  baseUrl?: string;
  fetch?: typeof fetch;
}

export class UatEmailError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
    this.name = "UatEmailError";
  }
}

export class UatEmailTimeoutError extends Error {
  constructor(
    message: string,
    readonly filters: MessageFilters,
  ) {
    super(message);
    this.name = "UatEmailTimeoutError";
  }
}

function env(name: string): string | undefined {
  return typeof process !== "undefined" ? process.env?.[name] : undefined;
}

function filterParams(filters: MessageFilters): Record<string, string> {
  const params: Record<string, string> = {};
  if (filters.to) params.to = filters.to;
  if (filters.from) params.from = filters.from;
  if (filters.subject) params.subject = filters.subject;
  if (filters.since) {
    params.since = filters.since instanceof Date ? filters.since.toISOString() : filters.since;
  }
  return params;
}

function describeFilters(filters: MessageFilters): string {
  const parts = Object.entries(filterParams(filters)).map(([k, v]) => `${k}=${v}`);
  return parts.length ? parts.join(", ") : "no filters";
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Client for the uat.email inbox API.
 *
 * ```ts
 * const mail = new UatEmail();
 * const to = await mail.generateAddress("signup");
 * const since = new Date();
 * // …submit the sign-up form with `to`…
 * const msg = await mail.waitForMessage({ to, since });
 * const code = msg.codes[0];
 * ```
 */
export class UatEmail {
  readonly baseUrl: string;
  readonly #token: string;
  readonly #fetch: typeof fetch;

  constructor(options: UatEmailOptions = {}) {
    const token = options.token ?? env(TOKEN_ENV_VAR);
    if (!token) {
      throw new UatEmailError(
        `No uat.email API token. Set ${TOKEN_ENV_VAR} or pass { token }. Create a token on your subdomain's Workspace page at ${DEFAULT_BASE_URL}/workspace.`,
        401,
        "missing_token",
      );
    }
    this.#token = token;
    this.baseUrl = (options.baseUrl ?? env(BASE_URL_ENV_VAR) ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.#fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  async #request<T>(
    path: string,
    params: Record<string, string> = {},
    { signal, deadline }: RequestControl = {},
  ): Promise<{ status: number; body: T }> {
    const url = new URL(`/api/v1${path}`, this.baseUrl);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

    for (;;) {
      const res = await this.#fetch(url, {
        headers: { Authorization: `Bearer ${this.#token}`, Accept: "application/json" },
        signal,
      });
      if (res.status === 429) {
        const retryAfter = Number(res.headers.get("Retry-After"));
        const delayMs = (Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : DEFAULT_RETRY_AFTER_SECONDS) * 1000;
        if (deadline !== undefined && Date.now() + delayMs >= deadline) throw new DeadlineReached();
        await sleep(delayMs, signal);
        continue;
      }
      const body = (await res.json().catch(() => ({}))) as T & {
        error?: { code?: string; message?: string };
      };
      if (!res.ok && res.status !== 404) {
        throw new UatEmailError(
          body.error?.message ?? `uat.email API returned ${res.status}`,
          res.status,
          body.error?.code ?? "http_error",
        );
      }
      return { status: res.status, body };
    }
  }

  /** The subdomain this token reads: address format, plan, retention and rate limit. */
  async workspace(): Promise<Workspace> {
    const { body } = await this.#request<{ workspace: Workspace }>("/workspace");
    return body.workspace;
  }

  /** A unique address on your subdomain, e.g. `signup-k3x9qa@acme-test.uat.email`. */
  async generateAddress(label?: string): Promise<string> {
    const { body } = await this.#request<{ address: string }>(
      "/addresses/generate",
      label ? { label } : {},
    );
    return body.address;
  }

  /** Recent messages, newest first. */
  async listMessages(options: ListMessagesOptions = {}): Promise<MessageSummary[]> {
    const params = filterParams(options);
    if (options.limit) params.limit = String(options.limit);
    const { body } = await this.#request<{ messages: MessageSummary[] }>("/messages", params);
    return body.messages;
  }

  /** A full message with text, links and codes, or `null` if it doesn't exist or has expired. */
  async getMessage(id: string): Promise<Message | null> {
    const { status, body } = await this.#request<{ message: Message }>(
      `/messages/${encodeURIComponent(id)}`,
    );
    return status === 404 ? null : body.message;
  }

  /**
   * Waits for the first message matching the filters and returns it in full.
   * Pass `since` (captured before triggering the email) so older mail can't match.
   * Throws `UatEmailTimeoutError` if nothing arrives within `timeoutMs`.
   */
  async waitForMessage(options: WaitForMessageOptions = {}): Promise<Message> {
    const { timeoutMs = 60_000, signal, ...filters } = options;
    const deadline = Date.now() + timeoutMs;
    const params = filterParams(filters);

    let throttled = false;

    for (;;) {
      const remaining = Math.ceil((deadline - Date.now()) / 1000);
      if (remaining <= 0) break;
      try {
        const { body } = await this.#request<{ message: Message | null; timed_out: boolean }>(
          "/messages/wait",
          { ...params, timeout_seconds: String(Math.min(remaining, MAX_WAIT_REQUEST_SECONDS)) },
          { signal, deadline },
        );
        if (body.message) return body.message;
      } catch (err) {
        if (!(err instanceof DeadlineReached)) throw err;
        throttled = true;
        break;
      }
    }

    const seconds = Math.round(timeoutMs / 1000);
    throw new UatEmailTimeoutError(
      throttled
        ? `Gave up waiting for an email matching ${describeFilters(filters)} after ${seconds}s: the API was rate limiting this token (429). Reduce parallel callers or use a token per CI job.`
        : `No email matching ${describeFilters(filters)} arrived within ${seconds}s. Check that the app actually sent it (email provider sandbox or allow-list) and that the address is right.`,
      filters,
    );
  }
}
