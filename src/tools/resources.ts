import { z } from "zod";
import { enc } from "./core.js";
import { args, compact, defineTool, type ToolDefinition } from "./helpers.js";

const publicMode = z.enum(["http", "tcp", "udp", "ssh", "rdp", "vnc", "inference"]);
const privateMode = z.enum(["host", "cidr", "http", "ssh", "inference", "gateway"]);
const portRange = z
  .string()
  .describe('Port range: "*" for all ports, "" for none, or a list like "80,443,8000-9000"');

/** Public resources, targets, rules, and private resources. */
export const resourceTools: ToolDefinition<any>[] = [
  // ---- Public resources ----
  defineTool({
    name: "list_public_resources",
    title: "List public resources",
    description:
      "List public resources (apps exposed through Pangolin at a public domain or port) in an organization.",
    kind: "read",
    input: {
      orgId: args.orgId,
      query: args.query,
      enabled: z.boolean().optional(),
      protocol: z.enum(["http", "https", "tcp", "udp", "ssh", "rdp", "vnc", "inference"]).optional(),
      authState: z.enum(["protected", "not_protected", "none"]).optional(),
      healthStatus: z.enum(["healthy", "degraded", "offline", "unknown"]).optional(),
      siteId: z.number().int().positive().optional().describe("Only resources with a target on this site"),
      order: args.order,
      page: args.page,
      pageSize: args.pageSize,
    },
    handler: async ({ orgId, ...q }, { client, org }) =>
      (await client.request("GET", `/org/${enc(org(orgId))}/public-resources`, { query: q })).data,
  }),
  defineTool({
    name: "get_public_resource",
    title: "Get public resource",
    description: "Get a public resource by its numeric resourceId.",
    kind: "read",
    input: { resourceId: args.id("resource ID") },
    handler: async ({ resourceId }, { client }) => (await client.request("GET", `/public-resource/${resourceId}`)).data,
  }),
  defineTool({
    name: "create_public_resource",
    title: "Create public resource",
    description:
      "Create a public resource. For HTTP: set mode 'http' and a domainId from list_domains, plus an optional subdomain " +
      "(use null/omit for the base domain; cname domains require the base domain). For raw TCP/UDP: set mode 'tcp' or 'udp' " +
      "and proxyPort (no domain). After creating, add at least one target with create_target.",
    kind: "write",
    input: {
      orgId: args.orgId,
      name: z.string().min(1).max(255),
      mode: publicMode.default("http"),
      domainId: z.string().optional().describe("Required for HTTP-style modes. From list_domains."),
      subdomain: z.string().nullable().optional().describe("Subdomain, e.g. 'my-app'. Omit or null for the base domain."),
      proxyPort: z.number().int().min(1).max(65535).optional().describe("Public port for tcp/udp resources"),
      extra: args.extra,
    },
    handler: async ({ orgId, extra, ...fields }, { client, org }) => {
      if ((fields.mode === "tcp" || fields.mode === "udp") && !fields.proxyPort) {
        throw new Error("tcp/udp resources need proxyPort.");
      }
      if (!["tcp", "udp"].includes(fields.mode) && !fields.domainId) {
        throw new Error(`mode '${fields.mode}' requires domainId (see list_domains).`);
      }
      return (await client.request("PUT", `/org/${enc(org(orgId))}/public-resource`, { body: { ...extra, ...compact(fields) } }))
        .data;
    },
  }),
  defineTool({
    name: "update_public_resource",
    title: "Update public resource",
    description:
      "Update a public resource: name, subdomain, enable/disable, SSO, block access, rules, and more. " +
      "Use `extra` for less common fields (headers, maintenance mode, load balancing, etc. — see describe_api_endpoint POST /public-resource/{resourceId}).",
    kind: "write",
    idempotent: true,
    input: {
      resourceId: args.id("resource ID"),
      name: z.string().min(1).max(255).optional(),
      subdomain: z.string().nullable().optional(),
      domainId: z.string().optional(),
      enabled: z.boolean().optional(),
      sso: z.boolean().optional().describe("Require Pangolin authentication (SSO)"),
      blockAccess: z.boolean().optional(),
      applyRules: z.boolean().optional().describe("Evaluate the resource's access rules"),
      ssl: z.boolean().optional(),
      extra: args.extra,
    },
    handler: async ({ resourceId, extra, ...fields }, { client }) =>
      (await client.request("POST", `/public-resource/${resourceId}`, { body: { ...extra, ...compact(fields) } })).data,
  }),
  defineTool({
    name: "delete_public_resource",
    title: "Delete public resource",
    description: "Permanently delete a public resource and its targets.",
    kind: "destructive",
    input: { resourceId: args.id("resource ID") },
    handler: async ({ resourceId }, { client }) =>
      (await client.request("DELETE", `/public-resource/${resourceId}`)).message ?? "Deleted",
  }),

  // ---- Targets ----
  defineTool({
    name: "list_targets",
    title: "List targets",
    description: "List the backend targets (site + host:port) that serve a public resource.",
    kind: "read",
    input: { resourceId: args.id("resource ID"), limit: args.limit, offset: args.offset },
    handler: async ({ resourceId, limit, offset }, { client }) =>
      (await client.request("GET", `/public-resource/${resourceId}/targets`, { query: { limit, offset } })).data,
  }),
  defineTool({
    name: "create_target",
    title: "Create target",
    description:
      "Add a backend target to a public resource: the site that hosts the backend and the ip/hostname and port to reach it. " +
      "HTTP resources require `method` (http, https, or h2c) — Pangolin skips HTTP targets without it.",
    kind: "write",
    input: {
      resourceId: args.id("resource ID"),
      siteId: args.id("site ID hosting the backend"),
      ip: z.string().describe("Backend IP or hostname as seen from the site, e.g. 'localhost' or '10.0.0.5'"),
      port: z.number().int().min(1).max(65535),
      method: z.enum(["http", "https", "h2c"]).optional().describe("Scheme used to reach the backend (HTTP resources)"),
      enabled: z.boolean().optional(),
      extra: args.extra,
    },
    handler: async ({ resourceId, extra, ...fields }, { client }) =>
      (await client.request("PUT", `/public-resource/${resourceId}/target`, { body: { ...extra, ...compact(fields) } })).data,
  }),
  defineTool({
    name: "update_target",
    title: "Update target",
    description: "Update a target's site, address, port, scheme, or enabled state. Use `extra` for health-check and path-routing fields.",
    kind: "write",
    idempotent: true,
    input: {
      targetId: args.id("target ID"),
      siteId: z.number().int().positive().optional(),
      ip: z.string().optional(),
      port: z.number().int().min(1).max(65535).optional(),
      method: z.enum(["http", "https", "h2c"]).optional(),
      enabled: z.boolean().optional(),
      extra: args.extra,
    },
    handler: async ({ targetId, extra, ...fields }, { client }) =>
      (await client.request("POST", `/target/${targetId}`, { body: { ...extra, ...compact(fields) } })).data,
  }),
  defineTool({
    name: "delete_target",
    title: "Delete target",
    description: "Delete a target from its resource.",
    kind: "destructive",
    input: { targetId: args.id("target ID") },
    handler: async ({ targetId }, { client }) => (await client.request("DELETE", `/target/${targetId}`)).message ?? "Deleted",
  }),

  // ---- Rules ----
  defineTool({
    name: "list_resource_rules",
    title: "List resource rules",
    description: "List access rules (allow/deny by IP, CIDR, path, country, ASN, etc.) on a public resource.",
    kind: "read",
    input: { resourceId: args.id("resource ID"), limit: args.limit, offset: args.offset },
    handler: async ({ resourceId, limit, offset }, { client }) =>
      (await client.request("GET", `/public-resource/${resourceId}/rules`, { query: { limit, offset } })).data,
  }),
  defineTool({
    name: "create_resource_rule",
    title: "Create resource rule",
    description:
      "Add an access rule to a public resource. ACCEPT bypasses auth, DROP blocks, PASS continues to auth. " +
      "Lower priority numbers are evaluated first. Rules only apply when the resource has applyRules enabled (see update_public_resource).",
    kind: "write",
    input: {
      resourceId: args.id("resource ID"),
      action: z.enum(["ACCEPT", "DROP", "PASS"]),
      match: z.enum(["CIDR", "IP", "PATH", "COUNTRY", "COUNTRY_IS_NOT", "ASN", "REGION", "METHOD"]),
      value: z.string().min(1).describe("Value to match, e.g. '10.0.0.0/8', '/api/*', 'US'"),
      priority: z.number().int().describe("Evaluation order (lower first)"),
      enabled: z.boolean().optional(),
    },
    handler: async ({ resourceId, ...fields }, { client }) =>
      (await client.request("PUT", `/public-resource/${resourceId}/rule`, { body: compact(fields) })).data,
  }),
  defineTool({
    name: "delete_resource_rule",
    title: "Delete resource rule",
    description: "Delete an access rule from a public resource.",
    kind: "destructive",
    input: { resourceId: args.id("resource ID"), ruleId: args.id("rule ID") },
    handler: async ({ resourceId, ruleId }, { client }) =>
      (await client.request("DELETE", `/public-resource/${resourceId}/rule/${ruleId}`)).message ?? "Deleted",
  }),

  // ---- Private resources ----
  defineTool({
    name: "list_private_resources",
    title: "List private resources",
    description:
      "List private resources: hosts, CIDR ranges, or services on a site that users and machines reach through the Pangolin client (no public exposure).",
    kind: "read",
    input: {
      orgId: args.orgId,
      query: args.query,
      mode: privateMode.optional(),
      siteId: z.number().int().positive().optional(),
      enabled: z.boolean().optional(),
      order: args.order,
      page: args.page,
      pageSize: args.pageSize,
    },
    handler: async ({ orgId, ...q }, { client, org }) =>
      (await client.request("GET", `/org/${enc(org(orgId))}/private-resources`, { query: q })).data,
  }),
  defineTool({
    name: "get_private_resource",
    title: "Get private resource",
    description: "Get a private resource by its numeric siteResourceId.",
    kind: "read",
    input: { siteResourceId: args.id("private resource ID (siteResourceId)") },
    handler: async ({ siteResourceId }, { client }) =>
      (await client.request("GET", `/private-resource/${siteResourceId}`)).data,
  }),
  defineTool({
    name: "create_private_resource",
    title: "Create private resource",
    description:
      "Create a private resource. mode 'host': destination is an IP or hostname (alias FQDN like 'db.internal' is required for hostnames). " +
      "mode 'cidr': destination is a CIDR like '10.0.0.0/24'. The org Admin role always has access; roleIds/userIds/clientIds grant additional access.",
    kind: "write",
    input: {
      orgId: args.orgId,
      name: z.string().min(1).max(255),
      siteIds: z.array(z.number().int().positive()).min(1).describe("Sites that can reach the destination"),
      mode: privateMode.default("host"),
      destination: z.string().describe("IP/hostname (host) or CIDR (cidr)"),
      alias: z.string().optional().describe("Internal FQDN alias, e.g. 'nas.internal'. Wildcards allowed."),
      roleIds: z.array(z.number().int()).default([]),
      userIds: z.array(z.string()).default([]),
      clientIds: z.array(z.number().int()).default([]),
      tcpPortRangeString: portRange.optional(),
      udpPortRangeString: portRange.optional(),
      disableIcmp: z.boolean().optional(),
      niceId: z.string().optional(),
      extra: args.extra,
    },
    handler: async ({ orgId, extra, ...fields }, { client, org }) =>
      (await client.request("PUT", `/org/${enc(org(orgId))}/private-resource`, { body: { ...extra, ...compact(fields) } }))
        .data,
  }),
  defineTool({
    name: "update_private_resource",
    title: "Update private resource",
    description:
      "Update a private resource. Note: roleIds/userIds/clientIds, when provided, replace the existing assignments.",
    kind: "write",
    idempotent: true,
    input: {
      siteResourceId: args.id("private resource ID (siteResourceId)"),
      name: z.string().min(1).max(255).optional(),
      siteIds: z.array(z.number().int().positive()).optional(),
      destination: z.string().optional(),
      alias: z.string().nullable().optional(),
      enabled: z.boolean().optional(),
      tcpPortRangeString: portRange.optional(),
      udpPortRangeString: portRange.optional(),
      disableIcmp: z.boolean().optional(),
      roleIds: z.array(z.number().int()).optional(),
      userIds: z.array(z.string()).optional(),
      clientIds: z.array(z.number().int()).optional(),
      extra: args.extra,
    },
    handler: async ({ siteResourceId, extra, ...fields }, { client }) =>
      (await client.request("POST", `/private-resource/${siteResourceId}`, { body: { ...extra, ...compact(fields) } })).data,
  }),
  defineTool({
    name: "delete_private_resource",
    title: "Delete private resource",
    description: "Permanently delete a private resource.",
    kind: "destructive",
    input: { siteResourceId: args.id("private resource ID (siteResourceId)") },
    handler: async ({ siteResourceId }, { client }) =>
      (await client.request("DELETE", `/private-resource/${siteResourceId}`)).message ?? "Deleted",
  }),
];
