# Strategy Lab Homepage and Route Shell — Design

## Intent

Turn the single Bitcoin/GBTC board into a small strategy lab where the homepage lets the user choose a board. The existing Bitcoin board must keep working unchanged while future boards (Kalshi arbitrage scanner, Ethereum/ETHA, S&P 500/SPY, Nasdaq-100/QQQ) get their own routes and modules.

## Goals

- Homepage at `/` lists five strategy boards with clear status: Bitcoin live, scanner next, Ethereum/S&P/Nasdaq planned.
- Existing Bitcoin/GBTC board moves to `/bitcoin` with all behavior preserved.
- Deep links work in both the local Node server and Netlify.
- Each board lives in its own module under `public/boards/` so future boards can be added without adding to one growing file.

## Non-goals

- No framework or build step.
- No scanner/ETH/S&P/Nasdaq board logic in this stage; they appear as planned cards only.
- No redesign of the existing Bitcoin board beyond adding a back link.

## Constraints

- Plain static HTML, CSS, ES modules; Node 22 server; existing Netlify function and redirects.
- No new dependencies.
- Unknown app paths should render a simple not-found view with a link home, not crash.

## Approaches considered

1. **Multi-path single HTML shell (chosen).** One `index.html` shell; server/Netlify serve it for app paths; `app.js` selects the board module from `location.pathname`. Uses normal links (full page loads), so timers and state from a board never linger across boards.
2. Separate HTML files per board. Simpler server but duplicates navigation/shell and needs its own page head per board.
3. React/Vite rewrite. Better long-term component reuse, but adds tooling and risks the working board now.

## Design

- `public/index.html` holds `#app`, the Bitcoin board markup inside `<template id="bitcoin-board-template">`, and loads `public/app.js`.
- `public/app.js` is the router. Routes: `/` → `home.js`, `/bitcoin` → `boards/bitcoin.js`, anything else → not-found view. Sets `document.title` per route.
- `public/home.js` renders the homepage: live Bitcoin card linking to `/bitcoin`, plus planned cards for the four upcoming boards (not links).
- `public/boards/bitcoin.js` is the existing `public/app.js` logic moved intact. It clones the template into `#app`, then calls its existing `bind()` and `load()`.
- Board pages include a shared top navigation with a “← All strategies” link back to `/`.
- `server/index.js` serves `index.html` for extensionless app paths; `netlify.toml` adds a catch-all 200 redirect to `/index.html` after the `/api/board` redirect.
- Shared homepage/card styles are appended to `public/styles.css`; existing board CSS is unchanged.

## Build order

1. This homepage/route-shell stage.
2. Kalshi arbitrage scanner (own design/approval).
3. Ethereum/ETHA board.
4. S&P 500/SPY board.
5. Nasdaq-100/QQQ board.
