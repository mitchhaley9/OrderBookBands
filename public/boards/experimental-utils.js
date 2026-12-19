export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
}

export function cents(value) {
  if (value == null || Number.isNaN(Number(value))) return "—";
  return `${(Number(value) * 100).toFixed(1)}¢`;
}

export function plainPrice(value, digits = 2) {
  if (value == null || Number.isNaN(Number(value))) return "—";
  return `$${Number(value).toFixed(digits)}`;
}

export function pct(value, digits = 1, signed = false) {
  if (value == null || Number.isNaN(Number(value))) return "—";
  const n = Number(value);
  return `${signed && n > 0 ? "+" : ""}${n.toFixed(digits)}%`;
}

export function compactNumber(value) {
  if (value == null || Number.isNaN(Number(value))) return "—";
  return Number(value).toLocaleString("en-US", { maximumFractionDigits: 0 });
}

export function formatDateTime(iso, { seconds = false } = {}) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    ...(seconds ? { second: "2-digit" } : {}),
    timeZoneName: "short",
  }).format(date);
}

export function formatDate(iso) {
  if (!iso) return "—";
  const date = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

export function timeAgo(iso) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const diff = Date.now() - date.getTime();
  const abs = Math.abs(diff);
  const minutes = Math.round(abs / 60000);
  if (abs < 60000) return "just now";
  if (minutes < 60) return `${minutes}m ${diff < 0 ? "from now" : "ago"}`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ${diff < 0 ? "from now" : "ago"}`;
  const days = Math.round(hours / 24);
  return `${days}d ${diff < 0 ? "from now" : "ago"}`;
}

export async function requestJson(url) {
  const response = await fetch(url, { cache: "no-store" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "The data source is unavailable");
  return data;
}

export function riskBanner(headline, text) {
  return `
    <div class="exp-risk" role="note">
      <strong>${esc(headline)}</strong>
      <span>${esc(text)}</span>
    </div>
  `;
}
