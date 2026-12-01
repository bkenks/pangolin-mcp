import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { PangolinApiError, type PangolinClient } from "../client.js";
import type { Config } from "../config.js";
import type { OpenApiIndex } from "../openapi.js";

export interface ToolContext {
  client: PangolinClient;
  config: Config;
  openapi: OpenApiIndex;
  /** Returns the orgId argument, falling back to PANGOLIN_ORG_ID. */
  org: (orgId?: string) => string;
}

export type ToolKind = "read" | "write" | "destructive";

export interface ToolDefinition<Shape extends z.ZodRawShape> {
  name: string;
  title: string;
  description: string;
  input: Shape;
  kind: ToolKind;
  /** Idempotent writes (e.g. updates) can be retried safely. */
  idempotent?: boolean;
  /** Register even in read-only mode (the handler enforces read-only itself). */
  alwaysRegister?: boolean;
  handler: (args: z.infer<z.ZodObject<Shape>>, ctx: ToolContext) => Promise<unknown>;
}

export function createContext(client: PangolinClient, config: Config, openapi: OpenApiIndex): ToolContext {
  return {
    client,
    config,
    openapi,
    org(orgId) {
      const id = orgId?.trim() || config.defaultOrgId;
      if (!id) {
        throw new Error("orgId is required (no PANGOLIN_ORG_ID default is configured). Use list_orgs to find it.");
      }
      return id;
    },
  };
}

export function registerTools(server: McpServer, ctx: ToolContext, tools: ToolDefinition<any>[]): string[] {
  const registered: string[] = [];
  for (const tool of tools) {
    if (ctx.config.readOnly && tool.kind !== "read" && !tool.alwaysRegister) continue;
    const kind: ToolKind = ctx.config.readOnly ? "read" : tool.kind;
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.input,
        annotations: {
          title: tool.title,
          readOnlyHint: kind === "read",
          destructiveHint: kind === "destructive",
          idempotentHint: kind === "read" || tool.idempotent === true,
          openWorldHint: true,
        },
      },
      (async (args: unknown): Promise<CallToolResult> => {
        try {
          const result = await tool.handler(args as any, ctx);
          return { content: [{ type: "text", text: format(result) }] };
        } catch (err) {
          return { isError: true, content: [{ type: "text", text: formatError(err) }] };
        }
      }) as any,
    );
    registered.push(tool.name);
  }
  return registered;
}

function format(value: unknown): string {
  if (value === undefined) return "OK";
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2);
}

function formatError(err: unknown): string {
  if (err instanceof PangolinApiError) {
    const details = err.body && typeof err.body === "object" ? `\n${JSON.stringify(err.body, null, 2)}` : "";
    return `${err.message}${details}`;
  }
  return err instanceof Error ? err.message : String(err);
}

/** Drops undefined values so optional tool args are not sent as explicit fields. */
export function compact<T extends Record<string, unknown>>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/** Shared argument schemas. */
export const args = {
  orgId: z
    .string()
    .optional()
    .describe("Organization ID. Optional if PANGOLIN_ORG_ID is configured. Find it with list_orgs."),
  page: z.number().int().positive().optional().describe("Page number (default 1)"),
  pageSize: z.number().int().positive().max(1000).optional().describe("Items per page (default 20)"),
  limit: z.number().int().positive().optional().describe("Max items to return"),
  offset: z.number().int().nonnegative().optional().describe("Pagination offset"),
  query: z.string().optional().describe("Free-text search filter"),
  order: z.enum(["asc", "desc"]).optional().describe("Sort order"),
  id: (what: string) => z.number().int().positive().describe(`Numeric ${what}`),
  extra: z
    .record(z.string(), z.unknown())
    .optional()
    .describe(
      "Additional request body fields not covered by the typed arguments, merged in as-is. " +
        "See describe_api_endpoint for the full schema.",
    ),
};

/** Identity helper that lets TypeScript infer handler argument types from `input`. */
export function defineTool<Shape extends z.ZodRawShape>(tool: ToolDefinition<Shape>): ToolDefinition<any> {
  return tool;
}
