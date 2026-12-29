// Serves the local build: the hub and four businesses, each on its own origin.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { profiles } = JSON.parse(await readFile(path.join(root, "sites.config.json"), "utf8"));
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
// Like GitHub Pages, which sends this header with every file. Hosts that read _headers
// send it only with the public agent files.
const CORS = { "Access-Control-Allow-Origin": "*" };

export async function serveAll() {
  const servers = await Promise.all(Object.entries(profiles.local).map(([id, address]) => {
    const folder = id === "hub" ? path.join(root, "dist", "local") : path.join(root, "dist", "local-sites", id);
    const server = createServer(async (request, response) => {
      const name = decodeURIComponent(new URL(request.url, address).pathname);
      const file = path.join(folder, name.endsWith("/") ? `${name}index.html` : name);
      if (!file.startsWith(folder + path.sep)) return response.writeHead(403).end();
      try {
        const body = await readFile(file);
        response.writeHead(200, { "Content-Type": TYPES[path.extname(file)] ?? "text/plain; charset=utf-8", "Cache-Control": "no-store", ...CORS }).end(body);
      } catch {
        response.writeHead(404, { "Content-Type": "text/plain", ...CORS }).end("Not found");
      }
    });
    return new Promise((done, fail) => server.once("error", fail).listen(Number(new URL(address).port), "127.0.0.1", () => done(server)));
  }));
  return () => Promise.all(servers.map((s) => new Promise((done) => { s.closeAllConnections(); s.close(done); })));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await serveAll();
  for (const [id, address] of Object.entries(profiles.local)) console.log(`${id.padEnd(22)} ${address}`);
  console.log("Press Ctrl+C to stop.");
}
