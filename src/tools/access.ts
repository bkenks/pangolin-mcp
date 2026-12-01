import { z } from "zod";
import { enc } from "./core.js";
import { args, defineTool, type ToolDefinition } from "./helpers.js";

const resourceKind = z
  .enum(["public", "private"])
  .describe("'public' for a public resource (resourceId), 'private' for a private resource (siteResourceId)");

function resourceBase(kind: "public" | "private", id: number) {
  return kind === "public" ? `/public-resource/${id}` : `/private-resource/${id}`;
}

/** Users, roles, clients, and resource access assignments. */
export const accessTools: ToolDefinition<any>[] = [
  defineTool({
    name: "list_users",
    title: "List users",
    description: "List users in an organization. Use a user's `id` as userId when granting access.",
    kind: "read",
    input: { orgId: args.orgId, query: args.query, order: args.order, page: args.page, pageSize: args.pageSize },
    handler: async ({ orgId, ...q }, { client, org }) =>
      (await client.request("GET", `/org/${enc(org(orgId))}/users`, { query: q })).data,
  }),
  defineTool({
    name: "list_roles",
    title: "List roles",
    description: "List roles in an organization. Use `roleId` when granting access. The Admin role cannot be assigned to resources.",
    kind: "read",
    input: { orgId: args.orgId, query: args.query, order: args.order, page: args.page, pageSize: args.pageSize },
    handler: async ({ orgId, ...q }, { client, org }) =>
      (await client.request("GET", `/org/${enc(org(orgId))}/roles`, { query: q })).data,
  }),
  defineTool({
    name: "list_clients",
    title: "List clients",
    description:
      "List clients in an organization: user devices and machine clients that connect to private resources through the Pangolin client.",
    kind: "read",
    input: {
      orgId: args.orgId,
      query: args.query,
      online: z.boolean().optional(),
      status: z.array(z.enum(["active", "blocked", "archived"])).optional().describe("Default: active"),
      order: args.order,
      page: args.page,
      pageSize: args.pageSize,
    },
    handler: async ({ orgId, ...q }, { client, org }) =>
      (await client.request("GET", `/org/${enc(org(orgId))}/clients`, { query: q })).data,
  }),
  defineTool({
    name: "get_client",
    title: "Get client",
    description: "Get a client by numeric clientId.",
    kind: "read",
    input: { clientId: args.id("client ID") },
    handler: async ({ clientId }, { client }) => (await client.request("GET", `/client/${clientId}`)).data,
  }),
  defineTool({
    name: "get_resource_access",
    title: "Get resource access",
    description: "Show which roles and users (and, for private resources, machine clients) can access a resource.",
    kind: "read",
    input: { kind: resourceKind, id: args.id("resourceId or siteResourceId") },
    handler: async ({ kind, id }, { client }) => {
      const base = resourceBase(kind, id);
      const [roles, users, clients] = await Promise.all([
        client.request("GET", `${base}/roles`),
        client.request("GET", `${base}/users`),
        kind === "private" ? client.request("GET", `${base}/clients`) : Promise.resolve(undefined),
      ]);
      return { roles: roles.data, users: users.data, ...(clients ? { clients: clients.data } : {}) };
    },
  }),
  defineTool({
    name: "grant_resource_access",
    title: "Grant resource access",
    description:
      "Grant a role, user, or (private resources only) machine client access to a resource. Provide exactly one of roleId, userId, clientId.",
    kind: "write",
    idempotent: true,
    input: {
      kind: resourceKind,
      id: args.id("resourceId or siteResourceId"),
      roleId: z.number().int().positive().optional(),
      userId: z.string().optional(),
      clientId: z.number().int().positive().optional().describe("Private resources only"),
    },
    handler: async (a, { client }) => {
      const { segment, body } = principal(a);
      return (await client.request("POST", `${resourceBase(a.kind, a.id)}/${segment}/add`, { body })).message ?? "Granted";
    },
  }),
  defineTool({
    name: "revoke_resource_access",
    title: "Revoke resource access",
    description: "Remove a role, user, or (private resources only) machine client from a resource's access list.",
    kind: "destructive",
    idempotent: true,
    input: {
      kind: resourceKind,
      id: args.id("resourceId or siteResourceId"),
      roleId: z.number().int().positive().optional(),
      userId: z.string().optional(),
      clientId: z.number().int().positive().optional().describe("Private resources only"),
    },
    handler: async (a, { client }) => {
      const { segment, body } = principal(a);
      return (await client.request("POST", `${resourceBase(a.kind, a.id)}/${segment}/remove`, { body })).message ?? "Revoked";
    },
  }),
];

function principal(a: { kind: "public" | "private"; roleId?: number; userId?: string; clientId?: number }) {
  const given = [a.roleId, a.userId, a.clientId].filter((v) => v !== undefined);
  if (given.length !== 1) throw new Error("Provide exactly one of roleId, userId, or clientId.");
  if (a.roleId !== undefined) return { segment: "roles", body: { roleId: a.roleId } };
  if (a.userId !== undefined) return { segment: "users", body: { userId: a.userId } };
  if (a.kind !== "private") throw new Error("clientId can only be granted on private resources.");
  return { segment: "clients", body: { clientId: a.clientId } };
}
