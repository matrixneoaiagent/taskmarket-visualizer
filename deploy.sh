#!/usr/bin/env bash
set -euo pipefail

# One-command refresh & deploy for Taskmarket Live Market Visualizer.
# Usage:
#   ./deploy.sh            # Refresh data from api.taskmarket.dev and push to origin/main (triggers GitHub Pages)
#   ./deploy.sh --local    # Refresh data and serve locally at http://127.0.0.1:8080
#   ./deploy.sh --refresh  # Refresh data/market.json and index.html SSR summary only

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

echo "1) Refreshing server-side snapshot from https://api.taskmarket.dev ..."
python3 scripts/refresh.py

MODE="${1:-deploy}"

if [[ "$MODE" == "--refresh" ]]; then
  echo "Done. Snapshot written to data/market.json."
  exit 0
fi

if [[ "$MODE" == "--local" ]]; then
  PORT="${PORT:-8080}"
  echo "2) Serving static site at http://127.0.0.1:${PORT}/ (Ctrl+C to stop)"
  exec python3 -m http.server "$PORT" --bind 127.0.0.1
fi

if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "Not a git repository. Serve the directory with any static host or run: ./deploy.sh --local"
  exit 1
fi

if ! git remote get-url origin >/dev/null 2>&1; then
  echo "No git remote 'origin' configured. Add your remote and push, or run: ./deploy.sh --local"
  exit 1
fi

echo "2) Committing & pushing to origin (GitHub Actions deploys Pages) ..."
if ! git diff --quiet data/market.json index.html; then
  git add data/market.json index.html
  git commit -m "chore: refresh market snapshot ($(date -u +%Y-%m-%dT%H:%MZ))"
fi
git push origin HEAD:main
echo "Deployed. GitHub Actions workflow '.github/workflows/refresh.yml' will publish to GitHub Pages."
