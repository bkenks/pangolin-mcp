// End-to-end test: spawns the built server over stdio against a mock Pangolin API.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const serverEntry = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const requests = [];

const spec = {
  openapi: "3.0.0",
  paths: {
    "/org/{orgId}/sites": { get: { tags: ["Site"], summary: "List all sites in an organization", parameters: [{ $ref: "#/components/parameters/orgId" }] } },
    "/org/{orgId}/health-checks": { get: { tags: ["Health Check"], summary: "List health checks" } },
    "/org/{orgId}/resources": { get: { tags: ["Public Resource (Legacy)"], summary: "List resources (legacy)" } },
  },
  components: { parameters: { orgId: { name: "orgId", in: "path", required: true, schema: { type: "string" } } } },
};

const mock = createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const url = new URL(req.url, "http://x");
    requests.push({ method: req.method, path: url.pathname, query: url.search, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : undefined });
    const send = (status, payload) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(payload));
    };
    if (url.pathname === "/v1/openapi.json") return send(200, spec);
    if (req.headers.authorization !== "Bearer test-key") return send(401, { data: null, success: false, error: true, message: "Unauthorized", status: 401 });
    if (url.pathname === "/v1/org/acme/sites") return send(200, { data: { sites: [{ siteId: 1, niceId: "home", name: "Home" }] }, success: true, error: false, message: "ok", status: 200 });
    if (url.pathname === "/v1/site/999") return send(404, { data: null, success: false, error: true, message: "Site not found", status: 404 });
    return send(200, { data: { echo: true }, success: true, error: false, message: "ok", status: 200 });
  });
});

let baseUrl;
before(async () => {
  await new Promise((r) => mock.listen(0, "127.0.0.1", r));
  baseUrl = `http://127.0.0.1:${mock.address().port}`;
});
after(() => mock.close());

async function connect(env) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverEntry],
    env: { PATH: process.env.PATH, PANGOLIN_API_URL: baseUrl, PANGOLIN_API_KEY: "test-key", ...env },
    stderr: "pipe",
  });
  const client = new Client({ name: "smoke", version: "0" });
  await client.connect(transport);
  return client;
}

const text = (r) => r.content[0].text;

test("lists tools and calls the API with defaults", async () => {
  const client = await connect({ PANGOLIN_ORG_ID: "acme" });
  try {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    for (const n of ["list_sites", "create_public_resource", "delete_site", "api_request"]) assert.ok(names.includes(n), n);
    assert.equal(tools.find((t) => t.name === "delete_site").annotations.destructiveHint, true);

    const sites = await client.callTool({ name: "list_sites", arguments: { pageSize: 5 } });
    assert.equal(sites.isError, undefined);
    assert.equal(JSON.parse(text(sites)).sites[0].niceId, "home");
    const last = requests.at(-1);
    assert.equal(last.path, "/v1/org/acme/sites");
    assert.equal(last.query, "?pageSize=5");
    assert.equal(last.auth, "Bearer test-key");

    const missing = await client.callTool({ name: "get_site", arguments: { siteId: 999 } });
    assert.equal(missing.isError, true);
    assert.match(text(missing), /Site not found/);

    await client.callTool({ name: "create_target", arguments: { resourceId: 7, siteId: 1, ip: "localhost", port: 8080, method: "http" } });
    assert.deepEqual(requests.at(-1), { method: "PUT", path: "/v1/public-resource/7/target", query: "", auth: "Bearer test-key", body: { siteId: 1, ip: "localhost", port: 8080, method: "http" } });

    await client.callTool({ name: "apply_blueprint", arguments: { blueprint: "public-resources:\n  app:\n    name: App\n" } });
    const bp = requests.at(-1);
    assert.equal(bp.path, "/v1/org/acme/blueprint");
    assert.deepEqual(JSON.parse(Buffer.from(bp.body.blueprint, "base64").toString()), { "public-resources": { app: { name: "App" } } });

    const search = JSON.parse(text(await client.callTool({ name: "search_api_endpoints", arguments: { query: "health" } })));
    assert.deepEqual(search.endpoints.map((e) => e.path), ["/org/{orgId}/health-checks"]);
    const desc = JSON.parse(text(await client.callTool({ name: "describe_api_endpoint", arguments: { method: "GET", path: "/org/{orgId}/sites" } })));
    assert.equal(desc.pathParams[0].name, "orgId");

    await client.callTool({ name: "api_request", arguments: { method: "GET", path: "/v1/org/acme/health-checks", query: { limit: 2 } } });
    assert.equal(requests.at(-1).path, "/v1/org/acme/health-checks");
  } finally {
    await client.close();
  }
});

test("read-only mode hides mutating tools and blocks raw writes", async () => {
  const client = await connect({ PANGOLIN_READ_ONLY: "true" });
  try {
    const names = (await client.listTools()).tools.map((t) => t.name);
    assert.ok(names.includes("list_sites"));
    assert.ok(!names.includes("delete_site"));
    assert.ok(!names.includes("create_public_resource"));
    const r = await client.callTool({ name: "api_request", arguments: { method: "DELETE", path: "/site/1" } });
    assert.equal(r.isError, true);
    assert.match(text(r), /read-only/);

    const noOrg = await client.callTool({ name: "list_sites", arguments: {} });
    assert.equal(noOrg.isError, true);
    assert.match(text(noOrg), /orgId is required/);
  } finally {
    await client.close();
  }
});
