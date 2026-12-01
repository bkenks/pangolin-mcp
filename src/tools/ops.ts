import { parse as parseYaml } from "yaml";
import { z } from "zod";
import type { HttpMethod } from "../client.js";
import { enc } from "./core.js";
import { args, defineTool, type ToolDefinition } from "./helpers.js";

const isoTime = z.string().optional();

/** Blueprints, audit logs, and the generic API escape hatch. */
export const opsTools: ToolDefinition<any>[] = [
  // ---- Blueprints ----
  defineTool({
    name: "list_blueprints",
    title: "List blueprints",
    description: "List blueprints that have been applied to an organization, with their status.",
    kind: "read",
    input: { orgId: args.orgId, limit: args.limit, offset: args.offset },
    handler: async ({ orgId, limit, offset }, { client, org }) =>
      (await client.request("GET", `/org/${enc(org(orgId))}/blueprints`, { query: { limit, offset } })).data,
  }),
  defineTool({
    name: "get_blueprint",
    title: "Get blueprint",
    description: "Get an applied blueprint by ID, including its contents and result.",
    kind: "read",
    input: { orgId: args.orgId, blueprintId: args.id("blueprint ID") },
    handler: async ({ orgId, blueprintId }, { client, org }) =>
      (await client.request("GET", `/org/${enc(org(orgId))}/blueprint/${blueprintId}`)).data,
  }),
  defineTool({
    name: "apply_blueprint",
    title: "Apply blueprint",
    description:
      "Apply a declarative blueprint (YAML or JSON, same format as Pangolin blueprint files) to an organization. " +
      "Blueprints create or update public resources, private resources, and targets keyed by identifier. " +
      "See https://docs.pangolin.net/manage/blueprints for the format.",
    kind: "write",
    idempotent: true,
    input: {
      orgId: args.orgId,
      blueprint: z.string().min(1).describe("Blueprint contents as YAML or JSON text"),
    },
    handler: async ({ orgId, blueprint }, { client, org }) => {
      let parsed: unknown;
      try {
        parsed = parseYaml(blueprint); // YAML is a superset of JSON
      } catch (err) {
        throw new Error(`Blueprint is not valid YAML/JSON: ${err instanceof Error ? err.message : err}`);
      }
      if (!parsed || typeof parsed !== "object") throw new Error("Blueprint must be a YAML/JSON object.");
      const encoded = Buffer.from(JSON.stringify(parsed), "utf8").toString("base64");
      return (await client.request("PUT", `/org/${enc(org(orgId))}/blueprint`, { body: { blueprint: encoded } })).data;
    },
  }),

  // ---- Logs ----
  defineTool({
    name: "query_request_logs",
    title: "Query request logs",
    description: "Query the HTTP request audit log for an organization (defaults to the last 7 days).",
    kind: "read",
    input: {
      orgId: args.orgId,
      timeStart: isoTime.describe("ISO 8601 start time (default: 7 days ago)"),
      timeEnd: isoTime.describe("ISO 8601 end time (default: now)"),
      resourceId: z.string().optional(),
      host: z.string().optional(),
      path: z.string().optional(),
      method: z.enum(["GET", "POST", "PUT", "DELETE", "PATCH"]).optional(),
      actor: z.string().optional(),
      action: z.boolean().optional().describe("true = allowed requests, false = denied"),
      ip: z.array(z.string()).optional(),
    },
    handler: async ({ orgId, ...q }, { client, org }) =>
      (await client.request("GET", `/org/${enc(org(orgId))}/logs/request`, { query: q })).data,
  }),
  defineTool({
    name: "query_access_logs",
    title: "Query access logs",
    description: "Query the access audit log (authentication and access decisions) for an organization (defaults to the last 7 days).",
    kind: "read",
    input: {
      orgId: args.orgId,
      timeStart: isoTime.describe("ISO 8601 start time (default: 7 days ago)"),
      timeEnd: isoTime.describe("ISO 8601 end time (default: now)"),
      resourceId: z.string().optional(),
      actor: z.string().optional(),
      type: z.string().optional(),
      action: z.boolean().optional(),
      ip: z.array(z.string()).optional(),
      limit: args.limit,
      offset: args.offset,
    },
    handler: async ({ orgId, ...q }, { client, org }) =>
      (await client.request("GET", `/org/${enc(org(orgId))}/logs/access`, { query: q })).data,
  }),
  defineTool({
    name: "query_action_logs",
    title: "Query action logs",
    description: "Query the admin action audit log (configuration changes) for an organization.",
    kind: "read",
    input: {
      orgId: args.orgId,
      timeStart: isoTime.describe("ISO 8601 start time"),
      timeEnd: isoTime.describe("ISO 8601 end time"),
      limit: args.limit,
      offset: args.offset,
      extra: z.record(z.string(), z.string()).optional().describe("Additional query filters"),
    },
    handler: async ({ orgId, extra, ...q }, { client, org }) =>
      (await client.request("GET", `/org/${enc(org(orgId))}/logs/action`, { query: { ...extra, ...q } })).data,
  }),

  // ---- Generic API access ----
  defineTool({
    name: "search_api_endpoints",
    title: "Search API endpoints",
    description:
      "Search the Pangolin Integration API endpoints (from the server's live OpenAPI spec) by keyword, tag, or method. " +
      "Use this to find operations not covered by the dedicated tools, then describe_api_endpoint and api_request. " +
      "Call with an empty query to list tags.",
    kind: "read",
    input: {
      query: z.string().default("").describe("Keywords, e.g. 'health check', 'invite', 'label attach'"),
      tag: z.string().optional().describe("Filter by tag, e.g. 'Site', 'Public Resource', 'Role'"),
      method: z.enum(["GET", "PUT", "POST", "PATCH", "DELETE"]).optional(),
      includeLegacy: z.boolean().default(false).describe("Include deprecated/legacy routes"),
      limit: z.number().int().positive().max(300).default(40),
    },
    handler: async ({ query, ...opts }, { openapi }) => {
      const result = await openapi.search(query, opts);
      if (!query && !opts.tag && !opts.method) return { tags: await openapi.tags(), ...result };
      return result;
    },
  }),
  defineTool({
    name: "describe_api_endpoint",
    title: "Describe API endpoint",
    description: "Show the path/query parameters and request body schema for one Integration API endpoint.",
    kind: "read",
    input: {
      method: z.enum(["GET", "PUT", "POST", "PATCH", "DELETE"]),
      path: z.string().describe("Path template exactly as returned by search_api_endpoints, e.g. /org/{orgId}/sites"),
    },
    handler: async ({ method, path }, { openapi }) => openapi.describe(method, path),
  }),
  defineTool({
    name: "api_request",
    title: "Raw API request",
    description:
      "Call any Pangolin Integration API endpoint directly. `path` is relative to the API base URL (without /v1), with " +
      "path parameters already substituted, e.g. /org/my-org/health-checks. In read-only mode only GET is allowed. " +
      "Note: Pangolin uses PUT to create, POST to update, and DELETE to delete.",
    kind: "destructive",
    alwaysRegister: true, // in read-only mode the handler rejects non-GET methods
    input: {
      method: z.enum(["GET", "PUT", "POST", "PATCH", "DELETE"]),
      path: z.string().regex(/^\//, "path must start with /"),
      query: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.union([z.string(), z.number()]))])).optional(),
      body: z.unknown().optional().describe("JSON request body"),
    },
    handler: async ({ method, path, query, body }, { client, config }) => {
      if (config.readOnly && method !== "GET") {
        throw new Error("Server is in read-only mode (PANGOLIN_READ_ONLY); only GET requests are allowed.");
      }
      if (/^\/v\d+\//.test(path)) path = path.replace(/^\/v\d+/, "");
      const res = await client.request(method as HttpMethod, path, { query, body });
      return { status: res.status, message: res.message, data: res.data };
    },
  }),
];
