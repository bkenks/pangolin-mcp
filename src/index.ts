#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createRequire } from "node:module";
import { PangolinClient } from "./client.js";
import { loadConfig } from "./config.js";
import { OpenApiIndex } from "./openapi.js";
import { accessTools } from "./tools/access.js";
import { coreTools } from "./tools/core.js";
import { createContext, registerTools } from "./tools/helpers.js";
import { opsTools } from "./tools/ops.js";
import { resourceTools } from "./tools/resources.js";

const { version } = createRequire(import.meta.url)("../package.json") as { version: string };

const INSTRUCTIONS = `Manage a Pangolin deployment (Pangolin Cloud or self-hosted) through its Integration API.

Concepts: an organization (orgId) contains sites (networks connected by a tunnel), public resources (apps exposed on a
public domain/port, each served by one or more targets = site + host:port), private resources (hosts/CIDRs reachable
through the Pangolin client), clients (user devices and machines), users, and roles.

Typical flows:
- Expose an app: list_domains -> create_public_resource (mode http, domainId, subdomain) -> create_target (siteId, ip, port, method).
- Private access: create_private_resource (siteIds, mode host|cidr, destination, alias) -> grant_resource_access.
- Anything else: search_api_endpoints -> describe_api_endpoint -> api_request.

IDs: endpoints take numeric IDs (siteId, resourceId, siteResourceId); "identifier"/niceId is the human-readable slug.
Destructive tools (delete_*, revoke_*) should be confirmed with the user first.`;

async function main() {
  const config = loadConfig();
  const client = new PangolinClient(config);
  const openapi = new OpenApiIndex(client);
  const ctx = createContext(client, config, openapi);

  const server = new McpServer({ name: "pangolin", version }, { instructions: INSTRUCTIONS });
  const tools = registerTools(server, ctx, [...coreTools, ...resourceTools, ...accessTools, ...opsTools]);

  await server.connect(new StdioServerTransport());
  console.error(
    `pangolin-mcp ${version} connected: ${config.baseUrl}` +
      `${config.defaultOrgId ? ` (default org: ${config.defaultOrgId})` : ""}` +
      `${config.readOnly ? " [read-only]" : ""}, ${tools.length} tools`,
  );
}

main().catch((err) => {
  console.error(`pangolin-mcp: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
