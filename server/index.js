import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadKalshi } from "./kalshi.js";
import { loadBitcoin, loadGbtcChain, newYorkDate, yahooPrice } from "./options.js";
import { buildStrategies } from "./hedge.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "..", "public");
const PORT = Number(process.env.PORT) || 3000;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

const cache = new Map();
const inflight = new Map();

function expirationLabel(iso) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(iso));
}

async function loadBoard(eventTicker) {
  const [kalshi, bitcoin] = await Promise.all([
    loadKalshi(eventTicker),
    loadBitcoin(),
  ]);
  const btc = bitcoin.price;

  const expiration = newYorkDate(kalshi.event.closeTime);
  let chain = null;
  let optionsError = null;
  try {
    chain = await loadGbtcChain(expiration);
  } catch (error) {
    optionsError = error.message;
  }

  let gbtc = chain?.lastPrice ?? null;
  if (!gbtc) {
    try {
      gbtc = await yahooPrice("GBTC");
    } catch {
      gbtc = null;
    }
  }
  if (!(gbtc > 0)) {
    throw new Error(optionsError || "GBTC price is unavailable");
  }
  const btcPerShare = gbtc / btc;
  const strategies = buildStrategies({
    markets: kalshi.markets,
    options: chain?.options ?? [],
    spot: btc,
    gbtc,
    btcPerShare,
    expiration,
    feeMultiplier: kalshi.feeMultiplier,
  });

  return {
    fetchedAt: new Date().toISOString(),
    btc,
    btcSource: bitcoin.source,
    gbtc,
    btcPerShare,
    feeMultiplier: kalshi.feeMultiplier,
    expiration,
    expirationLabel: expirationLabel(kalshi.event.closeTime),
    event: kalshi.event,
    events: kalshi.events,
    optionsError,
    strategies,
  };
}

function boardFor(eventTicker) {
  const key = eventTicker || "";
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 20_000) return Promise.resolve(hit.data);
  if (inflight.has(key)) return inflight.get(key);

  const pending = loadBoard(eventTicker || undefined)
    .then((data) => {
      cache.set(key, { at: Date.now(), data });
      return data;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, pending);
  return pending;
}

function explainFetchError(error) {
  const code = error?.cause?.code || "";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "ECONNRESET" || code === "ECONNREFUSED") {
    return "A market host could not be reached. That is a connection problem, not a rate limit. Refresh in a moment.";
  }
  if (String(error?.message || "").includes("429")) {
    return "A market host rate-limited the request. Wait a minute and refresh.";
  }
  return error?.message || "Market data is unavailable";
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(body));
}

async function serveStatic(res, pathname) {
  const requested = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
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
      const data = await boardFor(url.searchParams.get("event") || "");
      sendJson(res, 200, data);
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
