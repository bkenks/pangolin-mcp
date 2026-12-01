import type { Config } from "./config.js";

export type HttpMethod = "GET" | "PUT" | "POST" | "PATCH" | "DELETE";

export type QueryValue = string | number | boolean | Array<string | number> | null | undefined;

/** Standard Pangolin response envelope. */
interface PangolinEnvelope<T = unknown> {
  data: T;
  success: boolean;
  error: boolean;
  message: string;
  status: number;
}

export class PangolinApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly method: string,
    readonly path: string,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = "PangolinApiError";
  }
}

export interface RequestOptions {
  query?: Record<string, QueryValue>;
  body?: unknown;
}

export interface ApiResult<T = unknown> {
  status: number;
  message?: string;
  data: T;
}

function isEnvelope(value: unknown): value is PangolinEnvelope {
  return (
    typeof value === "object" &&
    value !== null &&
    "success" in value &&
    "status" in value &&
    ("data" in value || "message" in value)
  );
}

export class PangolinClient {
  constructor(private readonly config: Config) {}

  get baseUrl(): string {
    return this.config.baseUrl;
  }

  buildUrl(path: string, query?: Record<string, QueryValue>): URL {
    const cleanPath = path.startsWith("/") ? path : `/${path}`;
    const url = new URL(this.config.baseUrl + cleanPath);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value === undefined || value === null || value === "") continue;
      if (Array.isArray(value)) {
        for (const item of value) url.searchParams.append(key, String(item));
      } else {
        url.searchParams.set(key, String(value));
      }
    }
    return url;
  }

  async request<T = unknown>(method: HttpMethod, path: string, opts: RequestOptions = {}): Promise<ApiResult<T>> {
    const url = this.buildUrl(path, opts.query);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.config.apiKey}`,
      Accept: "application/json",
    };
    let body: string | undefined;
    if (opts.body !== undefined && method !== "GET") {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(opts.body);
    }

    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers,
        body,
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new PangolinApiError(`Request to ${url.origin} failed: ${reason}`, 0, method, path);
    }

    const text = await response.text();
    let parsed: unknown = text;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        // Non-JSON body (e.g. CSV export or proxy error page); keep raw text.
      }
    }

    if (!response.ok || (isEnvelope(parsed) && parsed.error)) {
      const message =
        (isEnvelope(parsed) && parsed.message) ||
        (typeof parsed === "string" && parsed.slice(0, 500)) ||
        response.statusText;
      throw new PangolinApiError(
        `Pangolin API ${method} ${path} failed (${response.status}): ${message}${hint(response.status)}`,
        response.status,
        method,
        path,
        parsed,
      );
    }

    if (isEnvelope(parsed)) {
      return { status: parsed.status ?? response.status, message: parsed.message, data: parsed.data as T };
    }
    return { status: response.status, data: parsed as T };
  }
}

function hint(status: number): string {
  switch (status) {
    case 401:
      return " — check that PANGOLIN_API_KEY is valid.";
    case 403:
      return " — the API key may be missing the permission for this action, or belongs to a different organization.";
    case 404:
      return " — the object may not exist, or (self-hosted) the Integration API may not be enabled at this URL.";
    default:
      return "";
  }
}
