import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { boardFor, explainFetchError } from "./board.js";
import { scanKalshi } from "./scanner.js";
import { loadEoyBuckets } from "./eoy.js";
import { loadNewsWatcher } from "./news.js";
import { loadMacroDivergence } from "./macro.js";
import { loadCatalystOptions } from "./catalysts.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "..", "public");
const PORT = Number(process.env.PORT) || 3000;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

function sendJson(res, status, body) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(body));
}

async function serveStatic(res, pathname) {
  const appPath = pathname === "/" || !path.extname(pathname);
  const requested = appPath ? "index.html" : pathname.replace(/^\/+/, "");
  const filePath = path.normalize(path.join(publicDir, requested));
  if (!filePath.startsWith(publicDir)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  try {
    const body = await readFile(filePath);
    const type = TYPES[path.extname(filePath)] || "application/octet-stream";
    res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
    res.end(body);
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not found");
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  if (url.pathname === "/favicon.ico") {
    res.writeHead(204);
    res.end();
    return;
  }
  if (url.pathname === "/api/board") {
    try {
      const cadence = url.searchParams.get("cadence") || undefined;
      const data = await boardFor(url.searchParams.get("event") || "", cadence, url.searchParams.get("asset") || "bitcoin");
      sendJson(res, 200, data);
    } catch (error) {
      sendJson(res, 502, { error: explainFetchError(error) });
    }
    return;
  }
  if (url.pathname === "/api/scanner") {
    try {
      sendJson(res, 200, await scanKalshi());
    } catch (error) {
      sendJson(res, 502, { error: explainFetchError(error) });
    }
    return;
  }
  if (url.pathname === "/api/eoy") {
    try {
      sendJson(res, 200, await loadEoyBuckets(url.searchParams.get("asset") || "bitcoin"));
    } catch (error) {
      sendJson(res, 502, { error: explainFetchError(error) });
    }
    return;
  }
  if (url.pathname === "/api/news") {
    try {
      sendJson(res, 200, await loadNewsWatcher());
    } catch (error) {
      sendJson(res, 502, { error: explainFetchError(error) });
    }
    return;
  }
  if (url.pathname === "/api/macro") {
    try {
      sendJson(res, 200, await loadMacroDivergence());
    } catch (error) {
      sendJson(res, 502, { error: explainFetchError(error) });
    }
    return;
  }
  if (url.pathname === "/api/catalysts") {
    try {
      sendJson(res, 200, await loadCatalystOptions());
    } catch (error) {
      sendJson(res, 502, { error: explainFetchError(error) });
    }
    return;
  }
  await serveStatic(res, url.pathname);
});

server.listen(PORT, () => {
  console.log(`GBTC hedge scanner at http://localhost:${PORT}`);
});
