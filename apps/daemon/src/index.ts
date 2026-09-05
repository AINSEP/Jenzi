import { createServer } from "node:http";
import { ProviderRegistry, ToolRegistry, type ResourceDef } from "@chassis/core";
import { sqliteProvider, registerDbActions } from "@chassis/db";
import { makeMetaTools } from "@chassis/ai";
import { exampleApp } from "./example-app.js";

/**
 * The daemon = the single-site "cell": one runtime, one app, its own DB.
 * CLI runs one of these; desktop supervises many; hosted schedules many.
 */
async function boot() {
  // 1. Wire providers (capabilities -> implementations).
  const providers = new ProviderRegistry();
  providers.register(sqliteProvider(process.env.DB_FILE ?? "app.sqlite"));

  // 2. Build the tool registry and let each domain register its actions.
  const tools = new ToolRegistry();
  registerDbActions(tools, providers);
  const meta = makeMetaTools(tools);

  // 3. Materialize the manifest's resources (idempotent).
  const ensure = tools.get("db.ensureResourceTable")!;
  for (const resource of exampleApp.resources) {
    await ensure.handler({ resource: resource as unknown as Record<string, unknown> }, {});
  }

  console.log(
    `[daemon] app="${exampleApp.name}"  capabilities=${JSON.stringify(providers.describe())}  tools=${tools.size()}`,
  );

  // 4. Serve. The AI path is just search_tools -> call_tool; REST is convenience.
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const json = (code: number, body: unknown) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(body, null, 2));
    };
    try {
      if (url.pathname === "/health") return json(200, { ok: true });
      if (url.pathname === "/capabilities") return json(200, providers.describe());
      if (url.pathname === "/tools") return json(200, tools.list());
      if (url.pathname === "/tools/search") {
        return json(200, await meta.search_tools.handler({ query: url.searchParams.get("q") ?? "" }));
      }
      if (url.pathname === "/call" && req.method === "POST") {
        const body = await readJson(req);
        const result = await meta.call_tool.handler(body as { name: string; input?: Record<string, unknown> }, {});
        return json(200, result);
      }
      // REST convenience: /<resource> GET=list POST=insert
      const resource = url.pathname.slice(1);
      if (resource && exampleApp.resources.some((r: ResourceDef) => r.name === resource)) {
        if (req.method === "GET") {
          return json(200, await tools.get("db.list")!.handler({ resource }, {}));
        }
        if (req.method === "POST") {
          const values = await readJson(req);
          return json(200, await tools.get("db.insert")!.handler({ resource, values }, {}));
        }
      }
      json(404, { error: "not found", try: ["/health", "/capabilities", "/tools", "/tools/search?q=", "POST /call", "/member"] });
    } catch (err) {
      json(500, { error: String((err as Error).message) });
    }
  });

  const port = Number(process.env.PORT ?? 4000);
  server.listen(port, () => console.log(`[daemon] listening on http://localhost:${port}`));
}

function readJson(req: import("node:http").IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

boot().catch((err) => {
  console.error("[daemon] failed to boot:", err);
  process.exit(1);
});
