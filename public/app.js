import { mountHome } from "./home.js";
import { mountBitcoinBoard } from "./boards/bitcoin.js";

const routes = new Map([
  ["/", { title: "Kalshi Strategy Lab", mount: mountHome }],
  ["/bitcoin", { title: "Bitcoin / GBTC hedge · Kalshi Strategy Lab", mount: mountBitcoinBoard }],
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
