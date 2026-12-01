export interface Config {
  /** Integration API base URL, always ending in the API version path (e.g. https://api.pangolin.net/v1). */
  baseUrl: string;
  apiKey: string;
  defaultOrgId?: string;
  readOnly: boolean;
  timeoutMs: number;
}

const DEFAULT_BASE_URL = "https://api.pangolin.net/v1";

function truthy(value: string | undefined): boolean {
  return ["1", "true", "yes", "on"].includes((value ?? "").trim().toLowerCase());
}

/**
 * Normalizes the configured API URL. If only a host is given (no path), the
 * `/v1` prefix used by both Pangolin Cloud and self-hosted deployments is appended.
 */
export function normalizeBaseUrl(raw: string): string {
  const url = new URL(raw.trim());
  let path = url.pathname.replace(/\/+$/, "");
  if (path === "") path = "/v1";
  return `${url.origin}${path}`;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const apiKey = env.PANGOLIN_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "PANGOLIN_API_KEY is not set. Create an organization or root API key in the Pangolin dashboard " +
        "(Organization → API Keys, or Server Admin → API Keys on self-hosted) and pass it via the environment.",
    );
  }

  const timeout = Number(env.PANGOLIN_TIMEOUT_MS ?? 30000);

  return {
    baseUrl: normalizeBaseUrl(env.PANGOLIN_API_URL || DEFAULT_BASE_URL),
    apiKey,
    defaultOrgId: env.PANGOLIN_ORG_ID?.trim() || undefined,
    readOnly: truthy(env.PANGOLIN_READ_ONLY),
    timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : 30000,
  };
}
