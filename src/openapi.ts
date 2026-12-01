import type { PangolinClient } from "./client.js";

/**
 * Lazily loads the OpenAPI document served by the configured Pangolin instance
 * (`<baseUrl>/openapi.json`) so endpoint discovery always matches the server's
 * actual version — important because Pangolin's API changes between releases.
 */

type JsonObject = Record<string, any>;

export interface EndpointSummary {
  method: string;
  path: string;
  tag?: string;
  summary: string;
  deprecated?: boolean;
}

const HTTP_METHODS = ["get", "put", "post", "patch", "delete"] as const;

export class OpenApiIndex {
  private spec?: Promise<JsonObject>;

  constructor(private readonly client: PangolinClient) {}

  private load(): Promise<JsonObject> {
    if (!this.spec) {
      this.spec = (async () => {
        const url = this.client.buildUrl("/openapi.json");
        const res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(30000) });
        if (!res.ok) throw new Error(`Could not load OpenAPI spec from ${url} (${res.status} ${res.statusText})`);
        return (await res.json()) as JsonObject;
      })();
      // Allow a retry on the next call if loading failed.
      this.spec.catch(() => (this.spec = undefined));
    }
    return this.spec;
  }

  async list(): Promise<EndpointSummary[]> {
    const spec = await this.load();
    const out: EndpointSummary[] = [];
    for (const [path, item] of Object.entries<JsonObject>(spec.paths ?? {})) {
      for (const method of HTTP_METHODS) {
        const op = item[method];
        if (!op) continue;
        out.push({
          method: method.toUpperCase(),
          path,
          tag: op.tags?.[0],
          summary: String(op.summary ?? op.description ?? "").trim(),
          deprecated: op.deprecated || (op.tags?.[0] ?? "").includes("Legacy") || undefined,
        });
      }
    }
    return out;
  }

  async search(query: string, opts: { tag?: string; method?: string; includeLegacy?: boolean; limit?: number }) {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    const all = await this.list();
    const scored = all
      .filter((e) => opts.includeLegacy || !e.deprecated)
      .filter((e) => !opts.method || e.method === opts.method.toUpperCase())
      .filter((e) => !opts.tag || (e.tag ?? "").toLowerCase().includes(opts.tag.toLowerCase()))
      .map((e) => {
        const hay = `${e.method} ${e.path} ${e.tag ?? ""} ${e.summary}`.toLowerCase();
        const score = terms.reduce((acc, t) => acc + (hay.includes(t) ? (e.path.toLowerCase().includes(t) ? 2 : 1) : 0), 0);
        return { e, score, matchedAll: terms.every((t) => hay.includes(t)) };
      })
      .filter((x) => terms.length === 0 || x.matchedAll)
      .sort((a, b) => b.score - a.score || a.e.path.localeCompare(b.e.path));
    const limit = opts.limit ?? 40;
    return { total: scored.length, endpoints: scored.slice(0, limit).map((x) => x.e) };
  }

  async tags(): Promise<string[]> {
    const all = await this.list();
    return [...new Set(all.map((e) => e.tag).filter((t): t is string => !!t))].sort();
  }

  async describe(method: string, path: string): Promise<JsonObject> {
    const spec = await this.load();
    const item = spec.paths?.[path];
    const op = item?.[method.toLowerCase()];
    if (!op) {
      throw new Error(`No ${method.toUpperCase()} ${path} in the OpenAPI spec. Use search_api_endpoints to find valid paths.`);
    }
    const resolve = (node: unknown, depth = 0, seen = new Set<string>()): unknown => {
      if (depth > 12 || node === null || typeof node !== "object") return node;
      if (Array.isArray(node)) return node.map((n) => resolve(n, depth + 1, seen));
      const obj = node as JsonObject;
      if (typeof obj.$ref === "string") {
        const ref = obj.$ref as string;
        if (seen.has(ref)) return { $ref: ref, note: "circular" };
        const target = ref
          .replace(/^#\//, "")
          .split("/")
          .reduce<any>((acc, key) => acc?.[key], spec);
        return resolve(target, depth + 1, new Set([...seen, ref]));
      }
      return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, resolve(v, depth + 1, seen)]));
    };

    const parameters = ((op.parameters ?? []) as unknown[]).map((p) => resolve(p)) as JsonObject[];
    return {
      method: method.toUpperCase(),
      path,
      tags: op.tags,
      summary: op.summary,
      description: op.description,
      deprecated: op.deprecated,
      pathParams: parameters.filter((p) => p.in === "path").map(simplifyParam),
      queryParams: parameters.filter((p) => p.in === "query").map(simplifyParam),
      requestBody: op.requestBody ? resolve(op.requestBody.content?.["application/json"]?.schema ?? op.requestBody) : undefined,
    };
  }
}

function simplifyParam(p: JsonObject) {
  return {
    name: p.name,
    required: p.required || undefined,
    description: p.description ?? p.schema?.description,
    schema: p.schema,
  };
}
