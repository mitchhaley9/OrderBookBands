const cache = new Map();

export async function fetchText(url, { timeout = 15000, headers = {} } = {}) {
  const response = await fetch(url, {
    headers: {
      accept: "*/*",
      "user-agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
      ...headers,
    },
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) throw new Error(`Feed responded ${response.status}`);
  return response.text();
}

export async function fetchJson(url, options = {}) {
  const text = await fetchText(url, {
    ...options,
    headers: { accept: "application/json", ...(options.headers ?? {}) },
  });
  return JSON.parse(text);
}

export function cached(key, ttlMs, loader) {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < ttlMs) return hit.promise;
  const promise = Promise.resolve().then(loader);
  cache.set(key, { at: now, promise });
  promise.catch(() => {
    const current = cache.get(key);
    if (current?.promise === promise) cache.delete(key);
  });
  return promise;
}

export function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function round(value, digits = 4) {
  if (!Number.isFinite(value)) return null;
  const scale = 10 ** digits;
  return Math.round((value + Number.EPSILON) * scale) / scale;
}

export function stripHtml(value) {
  return String(value ?? "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseRss(xml, source, limit = 12) {
  const items = [];
  const blocks = String(xml ?? "").match(/<item\b[\s\S]*?<\/item>/gi) ?? [];
  for (const block of blocks.slice(0, limit)) {
    const pick = (tag) => {
      const match = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i").exec(block);
      return match ? stripHtml(match[1]) : "";
    };
    const title = pick("title");
    const link = pick("link");
    const published = pick("pubDate") || pick("published") || pick("updated");
    const publishedAt = published ? new Date(published) : null;
    if (!title) continue;
    items.push({
      title,
      link,
      source,
      publishedAt: publishedAt && !Number.isNaN(publishedAt.getTime()) ? publishedAt.toISOString() : null,
    });
  }
  return items;
}

export function errorMessage(error) {
  if (!error) return "Unknown error";
  const message = error.message || String(error);
  if (/abort|timeout/i.test(message)) return "The data source timed out";
  return message;
}
