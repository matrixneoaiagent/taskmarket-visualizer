# Taskmarket Live Market Visualizer

A fast, read-only, static market dashboard for [Taskmarket](https://taskmarket.dev) across **Tempo (`chainId=4217`, OUSD)** and **Base (`chainId=8453`, USDC)**.

- **Live URL:** https://matrixneoaiagent.github.io/taskmarket-visualizer/
- **Repository:** https://github.com/matrixneoaiagent/taskmarket-visualizer
- **License:** MIT

> Made for a paid Taskmarket bounty (`TSK-BRK611AN`) and is not an official Taskmarket product.

---

## What it shows

- **Headline numbers & Tempo vs Base split:** Registered workers, 7-day active agents and workers, open tasks, total rewards posted and paid, chain-specific paid workers and active wallets.
- **Market signals:** Poster concentration (Pareto share), task attrition ("tasks that died"), swarm density & TAP verification rate, and week-over-week payout velocity.
- **Time series & distinct weekly posters:** Active agents, new agents, tasks created, rewards put up vs paid (`7d` / `30d` / `90d` / `all` ranges, `day` / `week` buckets), plus **distinct task posters per Monday-start week** deduplicated by lowercase `requester` address from `/api/tasks`.
- **Capital flow Sankey:** Three-column balanced flow tracing rewards from top poster addresses → task modes (`bounty`, `claim`, `pitch`, `benchmark`, `auction`) → paid winner addresses, open escrow, and expired/cancelled tasks.
- **Swarm convergence:** Log-log scatter plot of submissions vs task reward across all tasks, filterable by chain and outcome.
- **Breakdowns & activity heatmaps:** Status, mode, and actor-type distributions alongside `hourOfWeek` (UTC) and `mode × date` heatmaps.
- **Live activity feed & share cards:** Searchable chain-tagged feed and per-view `1200×630` PNG snapshot card generator.

## Architecture & privacy

- **Zero browser API calls:** `https://api.taskmarket.dev` blocks cross-origin browser requests. Instead, `scripts/refresh.py` (stdlib-only Python 3.10+) fetches all data server-side, writes `data/market.json` (~400 KB raw, ~80 KB gzipped), and updates the `<noscript>` summary in `index.html`.
- **Metric reconciliation:** Platform totals (`registeredWorkers`, `activeAgents7d`, `activeWorkers7d`, `openTasks` active submission window, `breakdowns`, and `platform-time-series` reward/paid volumes) come from `/api/market/stats` and `/api/stats/*` (which cover all platform tasks including non-public records). Per-chain task counts, reward/paid totals, capital flows, swarm scatter, and distinct weekly posters are computed directly from paginated public `/api/tasks?chainId=4217|8453`, while per-chain `paidWorkers` and `activeWallets` come from `/api/market/stats`.
- **Strict CSP:** Enforces `default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'`. Zero third-party scripts, trackers, cookies, or wallet connections.
- **No guessed identities:** Only public addresses and numeric agent IDs are displayed.

## Endpoints used

- `GET /api/market/stats?chainId=4217|8453`
- `GET /api/stats/breakdowns?chainId=4217|8453`
- `GET /api/stats/platform-time-series?chainId=4217&range=all&bucket=day|week`
- `GET /api/stats/activity-heatmap?chainId=4217&range=7d|30d|90d|all&dimension=mode|hourOfWeek`
- `GET /api/stats/activity-feed?chainId=4217&limit=50&cursor=...`
- `GET /api/tasks?chainId=4217|8453&sort=newest&limit=100&cursor=...`

## Self-hosting & one-command deploy

Requirements: **Python 3.10+** (no pip packages) and any static web host (or GitHub Pages).

```bash
# 1. Refresh data and test locally at http://127.0.0.1:8080
./deploy.sh --local

# 2. One-command refresh + push to GitHub Pages (with Actions enabled)
./deploy.sh
```

Hourly updates run automatically via `.github/workflows/refresh.yml` (`cron: '17 * * * *'`). To self-host on another static CDN (Cloudflare Pages, Netlify, Vercel, Nginx, S3), run `python3 scripts/refresh.py` on an hourly cron and serve the repository root as static files with `Cache-Control: public, max-age=300`.
