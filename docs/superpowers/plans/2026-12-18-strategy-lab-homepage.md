# Strategy Lab Homepage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a homepage board chooser and move the existing Bitcoin/GBTC board to `/bitcoin` without changing its behavior.

**Architecture:** One HTML shell serves `/` and `/bitcoin`. `public/app.js` chooses a view by pathname; `home.js` renders the chooser; `boards/bitcoin.js` clones the existing board template and runs its existing logic. Normal links are used, so each board navigation is a fresh page load.

**Tech Stack:** Vanilla ES modules, CSS, Node HTTP server, Netlify redirects.

**Spec:** `docs/superpowers/specs/2026-12-18-strategy-lab-homepage-design.md`

## Global Constraints

- No framework, build step, or new dependencies.
- Existing Bitcoin board behavior must remain unchanged.
- Planned boards are visible as cards but are not links.
- Direct visits to `/` and `/bitcoin` must work; unknown app paths show a not-found view.

## Review Focus

- Direct deep link `/bitcoin` must render the board, not a 404.
- Board timers and data loads must not run on the homepage.
- Each board navigation is a full page load, so stale intervals/state cannot leak.
- Netlify static assets must still resolve while app paths fall back to `index.html`.
- The back link must return to `/` from a board page.

---

### Task 1: Route shell, homepage, and Bitcoin board module

**Files:**
- Create: `public/home.js`
- Create: `public/boards/bitcoin.js` (from existing `public/app.js`)
- Modify: `public/app.js` (router)
- Modify: `public/index.html` (shell + template)
- Modify: `public/styles.css` (home/nav styles)
- Modify: `server/index.js` (app path fallback)
- Modify: `netlify.toml` (catch-all redirect)

**Interfaces:**
- Produces: `mountHome(root: HTMLElement): void` from `public/home.js`.
- Produces: `mountBitcoinBoard(root: HTMLElement): void` from `public/boards/bitcoin.js`.
- Consumes: `<template id="bitcoin-board-template">` in `public/index.html`.

- [ ] **Step 1: Verify current behavior is missing the homepage.** Start the server, open `/`, confirm it renders the Bitcoin board rather than a board chooser. This is the failing baseline for the new route shell.
- [ ] **Step 2: Move `public/app.js` to `public/boards/bitcoin.js` and export `mountBitcoinBoard(root)`.** The function clones `bitcoin-board-template` into `root`, then calls the existing `bind()` and `load()`. Remove top-level `bind(); load();`.
- [ ] **Step 3: Create `public/home.js`.** Render the hero, the live Bitcoin card linking to `/bitcoin`, and four planned non-link cards (Kalshi scanner, Ethereum/ETHA, S&P 500/SPY, Nasdaq-100/QQQ).
- [ ] **Step 4: Replace `public/app.js` with the router.** Map `/` to `mountHome`, `/bitcoin` to `mountBitcoinBoard`, and render a not-found view otherwise. Set `document.title` per route.
- [ ] **Step 5: Update `public/index.html`.** Body becomes `#app` plus the existing Bitcoin markup inside `<template id="bitcoin-board-template">`, with a back-to-home link in the board template. Load `/app.js`.
- [ ] **Step 6: Add homepage and navigation CSS.** Keep existing board styles. Add responsive card grid and planned states.
- [ ] **Step 7: Update server and Netlify routing.** Local server serves `index.html` for extensionless paths; Netlify gets `/* → /index.html 200` after `/api/board`.
- [ ] **Step 8: Verify in browser.**
  - `/` shows five cards, only Bitcoin links to `/bitcoin`.
  - `/bitcoin` loads live data, ticket, slider, ladder, and back link.
  - Unknown path shows not-found with home link.
  - Browser back returns to homepage.
  - No console errors; syntax checks pass.
- [ ] **Step 9: Commit the stage.** Commit docs and implementation together; do not push until the user approves.

