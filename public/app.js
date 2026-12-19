import { mountHome } from "./home.js";
import { mountBitcoinBoard } from "./boards/bitcoin.js";
import { mountScanner } from "./boards/scanner.js";
import { mountHedgeBoard } from "./boards/hedge.js";
import { mountEoyBuckets } from "./boards/eoy.js";
import { mountNewsWatcher } from "./boards/news.js";
import { mountMacroDivergence } from "./boards/macro.js";
import { mountCatalystOptions } from "./boards/catalysts.js";

const ETHEREUM = {
  asset: "ethereum",
  title: "Ethereum / ETHA hedge",
  underlyingName: "Ethereum",
  shareName: "ETHA",
  unit: "ETH",
  eyebrow: "Kalshi Ethereum × ETHA options",
  risks:
    "The floor assumes ETHA stays at today’s ratio to Ethereum. Equity options stop at 4:00pm ET. Kalshi settles on its published ETH benchmark. Both legs are priced at the ask, and the Kalshi cost includes the taker fee. A flat worst case is still not a locked profit.",
  sliderLabel: "Settlement Ethereum price",
  ladderLabel: "Ladder",
  chartNote:
    "The line breaks at the Kalshi settlement. Option value is intrinsic only. ETHA is Ethereum times the share ratio from this refresh.",
  cadences: ["next", "weekly"],
  cadenceLabels: { next: "Next", weekly: "Weekly" },
  defaultCadence: "next",
  settlementWord: "the settlement",
  forecastNote: "Used by Paid if it stays and Range boost.",
  placeholderStep: 10,
  placeholderOffset: 20,
  forecastMin: 100,
  forecastStep: 10,
  sliderStep: 100,
  sliderMinFloor: 100,
};

const SP500 = {
  asset: "sp500",
  title: "S&P 500 / SPY hedge",
  underlyingName: "S&P 500",
  shareName: "SPY",
  unit: "SPX pts",
  eyebrow: "Kalshi S&P 500 × SPY options · 4pm ET",
  risks:
    "The ratio assumes SPY stays at today’s ratio to the S&P 500. SPY options and the Kalshi market both reference the 4:00pm ET close. Both legs are priced at the ask, and the Kalshi cost includes the taker fee. A flat worst case is still not a locked profit.",
  sliderLabel: "Settlement index price",
  ladderLabel: "Strike ladder",
  chartNote:
    "The line breaks at the Kalshi settlement. SPY is the S&P 500 times the share ratio from this refresh.",
  cadences: ["next"],
  cadenceLabels: { next: "4pm close" },
  defaultCadence: "next",
  settlementWord: "the 4pm close",
  forecastNote: "Used by Paid if it stays.",
  placeholderStep: 100,
  placeholderOffset: 100,
  forecastMin: 1000,
  forecastStep: 50,
  sliderStep: 500,
  sliderMinFloor: 500,
};

const NASDAQ = {
  asset: "nasdaq",
  title: "Nasdaq-100 / QQQ hedge",
  underlyingName: "Nasdaq-100",
  shareName: "QQQ",
  unit: "NDX pts",
  eyebrow: "Kalshi Nasdaq-100 × QQQ options · 4pm ET",
  risks:
    "The ratio assumes QQQ stays at today’s ratio to the Nasdaq-100. QQQ options and the Kalshi market both reference the 4:00pm ET close. Both legs are priced at the ask, and the Kalshi cost includes the taker fee. A flat worst case is still not a locked profit.",
  sliderLabel: "Settlement index price",
  ladderLabel: "Strike ladder",
  chartNote:
    "The line breaks at the Kalshi settlement. QQQ is the Nasdaq-100 times the share ratio from this refresh.",
  cadences: ["next"],
  cadenceLabels: { next: "4pm close" },
  defaultCadence: "next",
  settlementWord: "the 4pm close",
  forecastNote: "Used by Paid if it stays.",
  placeholderStep: 100,
  placeholderOffset: 200,
  forecastMin: 1000,
  forecastStep: 50,
  sliderStep: 500,
  sliderMinFloor: 500,
};

const routes = new Map([
  ["/", { title: "Kalshi Strategy Lab", mount: mountHome }],
  ["/bitcoin", { title: "Bitcoin / GBTC hedge · Kalshi Strategy Lab", mount: mountBitcoinBoard }],
  ["/scanner", { title: "Kalshi arbitrage scanner · Kalshi Strategy Lab", mount: mountScanner }],
  ["/ethereum", { title: "Ethereum / ETHA hedge · Kalshi Strategy Lab", mount: (root) => mountHedgeBoard(root, ETHEREUM) }],
  ["/sp500", { title: "S&P 500 / SPY hedge · Kalshi Strategy Lab", mount: (root) => mountHedgeBoard(root, SP500) }],
  ["/nasdaq", { title: "Nasdaq-100 / QQQ hedge · Kalshi Strategy Lab", mount: (root) => mountHedgeBoard(root, NASDAQ) }],
  ["/eoy-buckets", { title: "Fee-free EOY range buckets · Kalshi Strategy Lab", mount: mountEoyBuckets }],
  ["/news-watcher", { title: "News divergence watcher · Kalshi Strategy Lab", mount: mountNewsWatcher }],
  ["/macro-divergence", { title: "Fed & CPI divergence · Kalshi Strategy Lab", mount: mountMacroDivergence }],
  ["/catalyst-options", { title: "Directional catalyst options · Kalshi Strategy Lab", mount: mountCatalystOptions }],
]);

function normalizePath(pathname) {
  return pathname.replace(/\/+$/, "") || "/";
}

function mountNotFound(root) {
  root.innerHTML = `
    <main class="app not-found">
      <nav class="board-nav" aria-label="Breadcrumb">
        <a class="back-link" href="/">← All strategies</a>
        <span class="board-nav-brand">Kalshi Strategy Lab</span>
      </nav>
      <section class="not-found-card">
        <p class="step">404</p>
        <h1>Page not found</h1>
        <p>That strategy board doesn’t exist yet. Head back to the homepage to see what’s available.</p>
        <a class="home-cta" href="/">Back to all strategies</a>
      </section>
    </main>
  `;
}

const root = document.getElementById("app");
const route = routes.get(normalizePath(window.location.pathname));
if (route) {
  document.title = route.title;
  route.mount(root);
} else {
  document.title = "Page not found · Kalshi Strategy Lab";
  mountNotFound(root);
}
