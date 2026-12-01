import { z } from "zod";
import { args, compact, defineTool, type ToolDefinition } from "./helpers.js";

/** Organizations, sites, and domains. */
export const coreTools: ToolDefinition<any>[] = [
  defineTool({
    name: "list_orgs",
    title: "List organizations",
    description: "List the Pangolin organizations the API key can access. Use this to discover orgId values.",
    kind: "read",
    input: { limit: args.limit, offset: args.offset },
    handler: async ({ limit, offset }, { client }) => (await client.request("GET", "/orgs", { query: { limit, offset } })).data,
  }),
  defineTool({
    name: "get_org",
    title: "Get organization",
    description: "Get details for an organization (name, subnet, settings).",
    kind: "read",
    input: { orgId: args.orgId },
    handler: async ({ orgId }, { client, org }) => (await client.request("GET", `/org/${enc(org(orgId))}`)).data,
  }),

  // ---- Sites ----
  defineTool({
    name: "list_sites",
    title: "List sites",
    description:
      "List sites in an organization. A site is a network (home lab, VPC, datacenter) connected to Pangolin through a site connector tunnel.",
    kind: "read",
    input: {
      orgId: args.orgId,
      query: args.query,
      online: z.boolean().optional().describe("Filter by online status"),
      status: z.enum(["pending", "approved"]).optional().describe("Filter by approval status"),
      sort_by: z.enum(["name", "megabytesIn", "megabytesOut"]).optional(),
      order: args.order,
      page: args.page,
      pageSize: args.pageSize,
    },
    handler: async ({ orgId, ...q }, { client, org }) =>
      (await client.request("GET", `/org/${enc(org(orgId))}/sites`, { query: q })).data,
  }),
  defineTool({
    name: "get_site",
    title: "Get site",
    description: "Get a site by numeric siteId, or by its identifier (niceId) within an organization.",
    kind: "read",
    input: {
      siteId: args.id("site ID").optional(),
      niceId: z.string().optional().describe("Site identifier (niceId), e.g. 'warehouse-west'. Requires orgId."),
      orgId: args.orgId,
    },
    handler: async ({ siteId, niceId, orgId }, { client, org }) => {
      if (siteId) return (await client.request("GET", `/site/${siteId}`)).data;
      if (niceId) return (await client.request("GET", `/org/${enc(org(orgId))}/site/${enc(niceId)}`)).data;
      throw new Error("Provide siteId or niceId.");
    },
  }),
  defineTool({
    name: "create_site",
    title: "Create site",
    description:
      "Create a new site. For a Newt site (type 'newt', the default), Pangolin generates the connector credentials " +
      "(newtId and secret). The secret is only returned in this response — surface it to the user so they can install the site connector.",
    kind: "write",
    input: {
      orgId: args.orgId,
      name: z.string().min(1).max(255).describe("Display name"),
      type: z.enum(["newt", "wireguard", "local"]).default("newt").describe("Site type (default 'newt')"),
      niceId: z.string().optional().describe("Identifier, unique within the org. Generated if omitted."),
      extra: args.extra,
    },
    handler: async ({ orgId, name, type, niceId, extra }, { client, org }) =>
      (await client.request("PUT", `/org/${enc(org(orgId))}/site`, { body: { ...extra, ...compact({ name, type, niceId }) } }))
        .data,
  }),
  defineTool({
    name: "update_site",
    title: "Update site",
    description: "Update a site's name, identifier, or connector settings.",
    kind: "write",
    idempotent: true,
    input: {
      siteId: args.id("site ID"),
      name: z.string().min(1).max(255).optional(),
      niceId: z.string().optional(),
      dockerSocketEnabled: z.boolean().optional(),
      autoUpdateEnabled: z.boolean().optional(),
      extra: args.extra,
    },
    handler: async ({ siteId, extra, ...fields }, { client }) =>
      (await client.request("POST", `/site/${siteId}`, { body: { ...extra, ...compact(fields) } })).data,
  }),
  defineTool({
    name: "delete_site",
    title: "Delete site",
    description: "Permanently delete a site. Resources routed through it will stop working.",
    kind: "destructive",
    input: { siteId: args.id("site ID") },
    handler: async ({ siteId }, { client }) => (await client.request("DELETE", `/site/${siteId}`)).message ?? "Deleted",
  }),
  defineTool({
    name: "restart_site",
    title: "Restart site",
    description: "Ask a site's connector to restart its tunnel.",
    kind: "write",
    input: { siteId: args.id("site ID") },
    handler: async ({ siteId }, { client }) => (await client.request("POST", `/site/${siteId}/restart`)).message ?? "OK",
  }),

  // ---- Domains ----
  defineTool({
    name: "list_domains",
    title: "List domains",
    description:
      "List domains in an organization. A domainId is required to create a public HTTP resource. " +
      "Domain types: 'ns' (base domain or any subdomain), 'cname' (base domain only — subdomain must be null), " +
      "'wildcard' (self-hosted only, like ns).",
    kind: "read",
    input: { orgId: args.orgId, limit: args.limit, offset: args.offset },
    handler: async ({ orgId, limit, offset }, { client, org }) =>
      (await client.request("GET", `/org/${enc(org(orgId))}/domains`, { query: { limit, offset } })).data,
  }),
];

export const enc = encodeURIComponent;
