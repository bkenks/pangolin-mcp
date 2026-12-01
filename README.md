# pangolin-mcp

An [MCP](https://modelcontextprotocol.io) server for [Pangolin](https://pangolin.net), built on the
[Pangolin Integration API](https://docs.pangolin.net/manage/integration-api). It lets an AI assistant
manage sites, public and private resources, targets, access rules, users, roles, clients, and
blueprints, and query audit logs. It works with Pangolin Cloud and self-hosted Pangolin.

## Prerequisites

1. **An API key.** In the Pangolin dashboard, go to **Organization → API Keys** (or **Server Admin → API Keys**
   for a root key on self-hosted) and create a key with the permissions you want the assistant to have.
   The key is shown only once. See [Integration API → Creating API Keys](https://docs.pangolin.net/manage/integration-api#creating-api-keys).
2. **Self-hosted only: enable the Integration API.** Set `flags.enable_integration_api: true` in `config.yml`
   and route `api.your-domain.com` to port `3003` through Traefik. See
   [Enable Integration API](https://docs.pangolin.net/self-host/advanced/integration-api).
3. Node.js 20+.

## Install

```bash
git clone <this repo> pangolin-mcp
cd pangolin-mcp
npm install
npm run build
```

## Configuration

| Variable | Required | Description |
| --- | --- | --- |
| `PANGOLIN_API_KEY` | yes | Organization or root API key (sent as `Authorization: Bearer …`). |
| `PANGOLIN_API_URL` | no | Integration API base URL. Default `https://api.pangolin.net/v1` (Cloud). Self-hosted: `https://api.your-domain.com/v1`. If you give only a host, `/v1` is added. |
| `PANGOLIN_ORG_ID` | no | Default organization ID, used when a tool call leaves out `orgId`. See [Organization ID](https://docs.pangolin.net/manage/organizations/org-id). |
| `PANGOLIN_READ_ONLY` | no | `true` exposes only read tools, and `api_request` accepts only `GET`. |
| `PANGOLIN_TIMEOUT_MS` | no | Request timeout. Default `30000`. |

### Claude Code

```bash
claude mcp add pangolin \
  -e PANGOLIN_API_KEY=your-key \
  -e PANGOLIN_ORG_ID=your-org \
  -- node /absolute/path/to/pangolin-mcp/dist/index.js
```

### Claude Desktop / other MCP clients

```json
{
  "mcpServers": {
    "pangolin": {
      "command": "node",
      "args": ["/absolute/path/to/pangolin-mcp/dist/index.js"],
      "env": {
        "PANGOLIN_API_URL": "https://api.pangolin.net/v1",
        "PANGOLIN_API_KEY": "your-key",
        "PANGOLIN_ORG_ID": "your-org"
      }
    }
  }
}
```

## Tools

| Area | Tools |
| --- | --- |
| Organizations | `list_orgs`, `get_org` |
| Sites | `list_sites`, `get_site` (by `siteId` or identifier), `create_site`, `update_site`, `delete_site`, `restart_site` |
| Domains | `list_domains` |
| Public resources | `list_public_resources`, `get_public_resource`, `create_public_resource`, `update_public_resource`, `delete_public_resource` |
| Targets | `list_targets`, `create_target`, `update_target`, `delete_target` |
| Rules | `list_resource_rules`, `create_resource_rule`, `delete_resource_rule` |
| Private resources | `list_private_resources`, `get_private_resource`, `create_private_resource`, `update_private_resource`, `delete_private_resource` |
| Access | `list_users`, `list_roles`, `list_clients`, `get_client`, `get_resource_access`, `grant_resource_access`, `revoke_resource_access` |
| Blueprints | `list_blueprints`, `get_blueprint`, `apply_blueprint` (YAML or JSON) |
| Logs | `query_request_logs`, `query_access_logs`, `query_action_logs` |
| Any endpoint | `search_api_endpoints`, `describe_api_endpoint`, `api_request` |

The Integration API has more than 270 routes. The dedicated tools cover the common flows from
[Common API Routes](https://docs.pangolin.net/manage/common-api-routes). For anything else (health checks,
labels, invitations, identity providers, AI gateway, and so on), the assistant can:

1. find the endpoint with `search_api_endpoints`, which reads your server's live `/v1/openapi.json`,
   so results match your Pangolin version;
2. look up its parameters with `describe_api_endpoint`;
3. call it with `api_request`.

Every tool carries MCP annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`), so clients can ask
for confirmation before deletes. Most create/update tools also take an `extra` object, which passes through
fields that don't have a typed argument.

### Example: expose an app

1. `list_domains` → pick a `domainId`
2. `create_public_resource` with `{ name: "Grafana", mode: "http", domainId, subdomain: "grafana" }`
3. `create_target` with `{ resourceId, siteId, ip: "localhost", port: 3000, method: "http" }`

## Notes

- Pangolin uses **PUT to create**, **POST to update**, and **DELETE to remove**.
- Endpoints take numeric IDs (`siteId`, `resourceId`, `siteResourceId`). The dashboard's **Identifier** is called
  `niceId` in the API.
- `create_site` returns the site connector secret only once. Save it from the response.
- Pangolin is under heavy development, and API routes may change between releases. If a dedicated tool breaks,
  use `api_request` until the tool is updated.

## Development

```bash
npm run dev      # tsc --watch
npm test         # build + end-to-end tests against a mock Pangolin API
npm run inspect  # open the MCP Inspector
```

## License

MIT
