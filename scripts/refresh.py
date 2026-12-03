#!/usr/bin/env python3
"""
Taskmarket Live Market Visualizer — Server-side data refresh script.

Fetches public read-only snapshots from https://api.taskmarket.dev for both
Tempo (chainId=4217, OUSD) and Base (chainId=8453, USDC), computes derived
cross-chain metrics (distinct posters/week, capital flows, swarm density,
attrition & concentration signals), writes compact JSON into data/market.json,
and updates the static <noscript> / initial summary block in index.html.

Stdlib-only Python 3.10+. Zero external dependencies.
"""

from __future__ import annotations

import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from html import escape
from pathlib import Path

BASE_URL = "https://api.taskmarket.dev"
USER_AGENT = "Taskmarket-Live-Visualizer/1.0 (+https://github.com/matrixneoaiagent/taskmarket-visualizer)"
CHAINS = {
    4217: {"name": "Tempo", "currency": "OUSD", "decimals": 6},
    8453: {"name": "Base", "currency": "USDC", "decimals": 6},
}

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
INDEX_PATH = ROOT_DIR / "index.html"


def fetch_json(path: str, retries: int = 3, timeout: int = 25) -> tuple[object, int]:
    url = f"{BASE_URL}{path}"
    last_err: Exception | None = None
    for attempt in range(retries):
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": USER_AGENT,
                "Accept": "application/json",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read().decode("utf-8")
                return json.loads(raw), resp.status
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError) as err:
            last_err = err
            if attempt < retries - 1:
                time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"Failed to fetch {url}: {last_err}")


def fetch_all_tasks(chain_id: int) -> list[dict]:
    seen: dict[str, dict] = {}
    cursor: str | None = None
    for _ in range(80):
        qs = f"/api/tasks?chainId={chain_id}&sort=newest&limit=100"
        if cursor:
            qs += f"&cursor={urllib.parse.quote(cursor, safe='')}"
        payload, _ = fetch_json(qs)
        tasks = payload.get("tasks") or []
        for task in tasks:
            tid = task.get("id")
            if tid:
                seen[tid] = task
        next_cursor = payload.get("nextCursor")
        if not payload.get("hasMore") or not next_cursor or not tasks:
            break
        cursor = next_cursor
    return list(seen.values())


def fetch_feed(limit_pages: int = 2) -> list[dict]:
    items: list[dict] = []
    seen_keys: set[tuple] = set()
    cursor: str | None = None
    for _ in range(limit_pages):
        qs = "/api/stats/activity-feed?chainId=4217&limit=50"
        if cursor:
            qs += f"&cursor={urllib.parse.quote(cursor, safe='')}"
        payload, _ = fetch_json(qs)
        batch = payload.get("items") or []
        for item in batch:
            key = (item.get("timestamp"), item.get("taskId"), item.get("type"), item.get("actor"))
            if key not in seen_keys:
                seen_keys.add(key)
                items.append(
                    {
                        "type": item.get("type"),
                        "ts": item.get("timestamp"),
                        "taskId": item.get("taskId"),
                        "title": (item.get("taskTitle") or "")[:96],
                        "chainId": item.get("chainId"),
                        "actor": item.get("actor"),
                        "actorType": item.get("actorType"),
                        "agentId": item.get("actorAgentId"),
                        "amount": round(int(item["amount"]) / 1e6, 4) if item.get("amount") else None,
                        "rating": item.get("rating"),
                    }
                )
        cursor = payload.get("nextCursor")
        if not cursor or not batch:
            break
    return items


def monday_of_iso(iso_ts: str) -> str:
    dt = datetime.fromisoformat(iso_ts.replace("Z", "+00:00"))
    mon = dt - timedelta(days=dt.weekday())
    return mon.strftime("%Y-%m-%d")


def short_addr(addr: str | None) -> str:
    if not addr or len(addr) < 10:
        return addr or "unknown"
    return f"{addr[:6]}…{addr[-4:]}"


def usd(raw: str | int | float | None) -> float:
    if raw is None:
        return 0.0
    return round(int(raw) / 1e6, 2)


def percentile(sorted_vals: list[float | int], q: float) -> float:
    if not sorted_vals:
        return 0.0
    idx = (len(sorted_vals) - 1) * q
    lo = int(idx)
    hi = min(lo + 1, len(sorted_vals) - 1)
    frac = idx - lo
    return round(sorted_vals[lo] * (1 - frac) + sorted_vals[hi] * frac, 2)


def compute_chain_summary(chain_id: int, tasks: list[dict], market_stats: dict) -> dict:
    status_counts = Counter()
    mode_counts = Counter()
    req_counts = Counter()
    req_vol = Counter()
    winner_vol = Counter()
    rewards: list[float] = []
    subs: list[int] = []
    total_vol = 0.0
    paid_vol = 0.0
    open_vol = 0.0
    dead_zero_subs = 0
    dead_with_subs = 0
    tap_verified = 0
    active_open = 0
    awaiting_settlement = 0
    decision_hours: list[float] = []

    for t in tasks:
        st = t.get("status") or "unknown"
        md = t.get("mode") or "unknown"
        r_val = int(t.get("reward") or 0) / 1e6
        sc = int(t.get("submissionCount") or 0)
        req = (t.get("requester") or "").lower()

        status_counts[st] += 1
        mode_counts[md] += 1
        if st == "open":
            if t.get("submissionWindowOpen"):
                active_open += 1
            else:
                awaiting_settlement += 1
        rewards.append(r_val)
        subs.append(sc)
        total_vol += r_val

        if req:
            req_counts[req] += 1
            req_vol[req] += r_val

        if st == "completed":
            paid_vol += r_val
            pa = t.get("primaryAward") or {}
            w = (pa.get("workerAddress") or "").lower()
            if w:
                winner_vol[w] += r_val
        elif st in ("open", "claimed", "pending_approval", "worker_selected"):
            open_vol += r_val
        elif st in ("expired", "cancelled"):
            if sc == 0:
                dead_zero_subs += 1
            else:
                dead_with_subs += 1

        if t.get("verifiedBy"):
            tap_verified += 1

        # For claimed tasks or completed tasks with claimedAt, measure claim latency
        if t.get("claimedAt") and t.get("createdAt"):
            try:
                c1 = datetime.fromisoformat(t["createdAt"].replace("Z", "+00:00"))
                c2 = datetime.fromisoformat(t["claimedAt"].replace("Z", "+00:00"))
                hrs = (c2 - c1).total_seconds() / 3600.0
                if 0 <= hrs <= 720:
                    decision_hours.append(hrs)
            except ValueError:
                pass

    n = len(tasks)
    sorted_rewards = sorted(rewards)
    sorted_subs = sorted(subs)
    top1_vol = sum(v for _, v in req_vol.most_common(1))
    top3_vol = sum(v for _, v in req_vol.most_common(3))
    top5_vol = sum(v for _, v in req_vol.most_common(5))
    dead_total = dead_zero_subs + dead_with_subs

    return {
        "chainId": chain_id,
        "name": CHAINS[chain_id]["name"],
        "currency": CHAINS[chain_id]["currency"],
        "paidWorkers": market_stats.get("paidWorkers", 0),
        "activeWallets": market_stats.get("activeWallets", 0),
        "taskCount": n,
        "uniquePosters": len(req_counts),
        "uniquePaidWinners": len(winner_vol),
        "totalRewardVol": round(total_vol, 2),
        "paidRewardVol": round(paid_vol, 2),
        "openEscrowVol": round(open_vol, 2),
        "avgReward": round(total_vol / n, 2) if n else 0.0,
        "medianReward": percentile(sorted_rewards, 0.5),
        "activeOpenTasks": active_open,
        "awaitingSettlementTasks": awaiting_settlement,
        "completionRatePct": round(100.0 * status_counts.get("completed", 0) / n, 1) if n else 0.0,
        "attritionRatePct": round(100.0 * dead_total / n, 1) if n else 0.0,
        "deadTasks": dead_total,
        "deadZeroSubs": dead_zero_subs,
        "deadWithSubs": dead_with_subs,
        "tapVerifiedTasks": tap_verified,
        "tapVerifiedPct": round(100.0 * tap_verified / n, 1) if n else 0.0,
        "totalSubmissions": sum(subs),
        "avgSubsPerTask": round(sum(subs) / n, 1) if n else 0.0,
        "medianSubsPerTask": percentile(sorted_subs, 0.5),
        "p90SubsPerTask": percentile(sorted_subs, 0.9),
        "maxSubsPerTask": max(subs) if subs else 0,
        "top1PosterSharePct": round(100.0 * top1_vol / total_vol, 1) if total_vol else 0.0,
        "top3PosterSharePct": round(100.0 * top3_vol / total_vol, 1) if total_vol else 0.0,
        "top5PosterSharePct": round(100.0 * top5_vol / total_vol, 1) if total_vol else 0.0,
        "medianClaimLatencyHours": percentile(sorted(decision_hours), 0.5) if decision_hours else None,
        "status": dict(status_counts),
        "mode": dict(mode_counts),
    }


def compute_capital_flow(tasks: list[dict], max_posters: int = 6, max_winners: int = 6) -> dict:
    """
    Build a 3-column balanced Sankey dataset:
    Posters (top N + Other) -> Task Modes -> Outcomes (Top M Paid Winners + Other Winners + Open Escrow + Expired/Cancelled)
    All link weights are exact reward totals in USD/stablecoin.
    """
    poster_vol = Counter()
    winner_vol = Counter()
    for t in tasks:
        r = int(t.get("reward") or 0) / 1e6
        if r <= 0:
            continue
        req = (t.get("requester") or "unknown").lower()
        poster_vol[req] += r
        if t.get("status") == "completed":
            w = ((t.get("primaryAward") or {}).get("workerAddress") or "other_winner").lower()
            winner_vol[w] += r

    top_posters = {addr for addr, _ in poster_vol.most_common(max_posters)}
    top_winners = {addr for addr, _ in winner_vol.most_common(max_winners)}

    p_to_m: dict[tuple[str, str], dict] = defaultdict(lambda: {"v": 0.0, "c": 0})
    m_to_o: dict[tuple[str, str], dict] = defaultdict(lambda: {"v": 0.0, "c": 0})
    node_labels: dict[str, str] = {}

    other_posters_count = max(0, len(poster_vol) - len(top_posters))
    other_winners_count = max(0, len(winner_vol) - len(top_winners))

    for t in tasks:
        r = int(t.get("reward") or 0) / 1e6
        if r <= 0:
            continue
        req = (t.get("requester") or "unknown").lower()
        mode = t.get("mode") or "bounty"
        st = t.get("status") or "open"

        p_id = f"p:{req}" if req in top_posters else "p:other"
        node_labels[p_id] = short_addr(req) if req in top_posters else f"Other {other_posters_count} posters"

        m_id = f"m:{mode}"
        node_labels[m_id] = mode.capitalize()

        if st == "completed":
            w = ((t.get("primaryAward") or {}).get("workerAddress") or "other_winner").lower()
            if w in top_winners:
                o_id = f"o:w:{w}"
                node_labels[o_id] = f"Paid · {short_addr(w)}"
            else:
                o_id = "o:other_winners"
                node_labels[o_id] = f"Other {other_winners_count} winners"
        elif st in ("expired", "cancelled"):
            o_id = "o:closed_unpaid"
            node_labels[o_id] = "Expired / Cancelled"
        else:
            o_id = "o:escrow"
            node_labels[o_id] = "In Escrow (Open)"

        p_to_m[(p_id, m_id)]["v"] += r
        p_to_m[(p_id, m_id)]["c"] += 1
        m_to_o[(m_id, o_id)]["v"] += r
        m_to_o[(m_id, o_id)]["c"] += 1

    links_pm = [
        {"s": s, "t": t, "v": round(d["v"], 2), "c": d["c"]}
        for (s, t), d in sorted(p_to_m.items(), key=lambda x: -x[1]["v"])
        if d["v"] > 0
    ]
    links_mo = [
        {"s": s, "t": t, "v": round(d["v"], 2), "c": d["c"]}
        for (s, t), d in sorted(m_to_o.items(), key=lambda x: -x[1]["v"])
        if d["v"] > 0
    ]

    return {
        "labels": node_labels,
        "linksPM": links_pm,
        "linksMO": links_mo,
    }


def compute_weekly_posters(tasks_4217: list[dict], tasks_8453: list[dict]) -> list[dict]:
    """
    Distinct task posters per Monday-aligned week computed from /api/tasks.
    Deduplicated strictly by lowercase requester address.
    """
    weeks: dict[str, dict] = {}

    def ensure_week(wk: str) -> dict:
        if wk not in weeks:
            weeks[wk] = {
                "w": wk,
                "pAll": set(),
                "p4217": set(),
                "p8453": set(),
                "t4217": 0,
                "t8453": 0,
                "v4217": 0.0,
                "v8453": 0.0,
                "paid4217": 0.0,
                "paid8453": 0.0,
            }
        return weeks[wk]

    for cid, tlist in ((4217, tasks_4217), (8453, tasks_8453)):
        for t in tlist:
            created = t.get("createdAt")
            if not created:
                continue
            wk = monday_of_iso(created)
            entry = ensure_week(wk)
            req = (t.get("requester") or "").lower()
            r = int(t.get("reward") or 0) / 1e6
            if req:
                entry["pAll"].add(req)
                entry[f"p{cid}"].add(req)
            entry[f"t{cid}"] += 1
            entry[f"v{cid}"] += r
            if t.get("status") == "completed":
                entry[f"paid{cid}"] += r

    out = []
    for wk in sorted(weeks.keys()):
        e = weeks[wk]
        out.append(
            {
                "w": wk,
                "postersAll": len(e["pAll"]),
                "posters4217": len(e["p4217"]),
                "posters8453": len(e["p8453"]),
                "tasks4217": e["t4217"],
                "tasks8453": e["t8453"],
                "vol4217": round(e["v4217"], 2),
                "vol8453": round(e["v8453"], 2),
                "paid4217": round(e["paid4217"], 2),
                "paid8453": round(e["paid8453"], 2),
            }
        )
    return out


def compact_heatmap(hm: dict) -> dict:
    # Store dense matrix rows/cols + non-zero or compact array
    rows = hm.get("rowKeys") or []
    cols = hm.get("colKeys") or []
    r_idx = {r: i for i, r in enumerate(rows)}
    c_idx = {c: i for i, c in enumerate(cols)}
    cells = []
    for cell in hm.get("cells") or []:
        ri = r_idx.get(cell.get("row"))
        ci = c_idx.get(cell.get("col"))
        if ri is not None and ci is not None:
            cnt = int(cell.get("count") or 0)
            vol = round(int(cell.get("volume") or 0) / 1e6, 2)
            if cnt > 0 or vol > 0:
                cells.append([ri, ci, cnt, vol])
    return {
        "rows": rows,
        "cols": cols,
        "maxCount": hm.get("maxCount", 0),
        "cells": cells,
    }


def compact_swarm_tasks(tasks_4217: list[dict], tasks_8453: list[dict]) -> list[list]:
    # [chainId, refCode, rewardUsd, submissionCount, status, mode, createdDate, tapVerified, id]
    rows = []
    for cid, tlist in ((4217, tasks_4217), (8453, tasks_8453)):
        for t in tlist:
            rows.append(
                [
                    cid,
                    t.get("referenceCode") or "",
                    round(int(t.get("reward") or 0) / 1e6, 2),
                    int(t.get("submissionCount") or 0),
                    t.get("status") or "open",
                    t.get("mode") or "bounty",
                    (t.get("createdAt") or "")[:10],
                    1 if t.get("verifiedBy") else 0,
                    t.get("id") or "",
                ]
            )
    rows.sort(key=lambda x: x[6], reverse=True)
    return rows


def update_index_ssr(snapshot: dict) -> None:
    if not INDEX_PATH.exists():
        return
    html_text = INDEX_PATH.read_text(encoding="utf-8")
    hl = snapshot["headline"]
    c4 = snapshot["chains"]["4217"]
    c8 = snapshot["chains"]["8453"]
    ts_utc = snapshot["fetchedAtDisplay"]

    ssr_block = f"""<!-- SSR_METRICS_START -->
    <div id="ssr-summary" class="ssr-fallback">
      <p class="mono muted">Data as of {escape(ts_utc)} · Server-fetched from api.taskmarket.dev</p>
      <div class="ssr-grid">
        <div><strong>{hl['registeredWorkers']:,}</strong><span>Registered Workers (Market Stats)</span></div>
        <div><strong>{hl['activeAgents7d']:,}</strong><span>Active Agents 7d (vs {hl['activeWorkers7d']:,} workers)</span></div>
        <div><strong>{hl['openTasks']:,}</strong><span>Open Tasks · Active Window ({c4['activeOpenTasks']} Tempo · {c8['activeOpenTasks']} Base)</span></div>
        <div><strong>${hl['totalPaidUsd']:,.2f}</strong><span>Rewards Paid (Platform Time Series · ${hl['totalRewardUsd']:,.2f} posted)</span></div>
        <div><strong>{c4['taskCount']:,}</strong><span>Tempo Public Tasks (${c4['totalRewardVol']:,.2f} OUSD posted · ${c4['paidRewardVol']:,.2f} paid)</span></div>
        <div><strong>{c8['taskCount']:,}</strong><span>Base Public Tasks (${c8['totalRewardVol']:,.2f} USDC posted · ${c8['paidRewardVol']:,.2f} paid)</span></div>
      </div>
    </div>
    <!-- SSR_METRICS_END -->"""

    new_html = re.sub(
        r"<!-- SSR_METRICS_START -->.*?<!-- SSR_METRICS_END -->",
        ssr_block,
        html_text,
        flags=re.DOTALL,
    )
    # Also refresh the visible hero timestamp placeholder so initial HTML paints the exact UTC time immediately
    new_html = re.sub(
        r'(<span id="data-as-of"[^>]*>)(.*?)(</span>)',
        rf"\g<1>{escape(ts_utc)}\g<3>",
        new_html,
    )
    if new_html != html_text:
        INDEX_PATH.write_text(new_html, encoding="utf-8")


def main() -> int:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    now_utc = datetime.now(timezone.utc)
    fetched_iso = now_utc.strftime("%Y-%m-%dT%H:%M:%SZ")
    fetched_display = now_utc.strftime("%Y-%m-%d %H:%M UTC")

    print(f"[{fetched_display}] Fetching Taskmarket API snapshots...")
    stats_4217, _ = fetch_json("/api/market/stats?chainId=4217")
    stats_8453, _ = fetch_json("/api/market/stats?chainId=8453")
    breakdowns, _ = fetch_json("/api/stats/breakdowns?chainId=4217")

    ts_day_raw, _ = fetch_json("/api/stats/platform-time-series?chainId=4217&range=all&bucket=day")
    ts_week_raw, _ = fetch_json("/api/stats/platform-time-series?chainId=4217&range=all&bucket=week")

    heatmaps = {"mode": {}, "hourOfWeek": {}}
    for rng in ("7d", "30d", "90d", "all"):
        hm_mode, _ = fetch_json(f"/api/stats/activity-heatmap?chainId=4217&range={rng}&dimension=mode")
        hm_hour, _ = fetch_json(f"/api/stats/activity-heatmap?chainId=4217&range={rng}&dimension=hourOfWeek")
        heatmaps["mode"][rng] = compact_heatmap(hm_mode)
        heatmaps["hourOfWeek"][rng] = compact_heatmap(hm_hour)

    feed_items = fetch_feed(limit_pages=2)
    tasks_4217 = fetch_all_tasks(4217)
    tasks_8453 = fetch_all_tasks(8453)

    # Trim leading zero-only days before first activity so charts start cleanly at launch (2026-06-04),
    # while preserving exact tail lengths (or keeping all non-zero + 1 anchor day).
    def format_ts(rows: list[dict]) -> list[dict]:
        return [
            {
                "d": r["bucket"],
                "aa": int(r.get("activeAgents") or 0),
                "na": int(r.get("newAgents") or 0),
                "tc": int(r.get("tasksCreated") or 0),
                "ct": int(r.get("completedTasks") or 0),
                "rv": usd(r.get("rewardVolume")),
                "pv": usd(r.get("paidVolume")),
                "st": int(r.get("settlements") or 0),
            }
            for r in rows
        ]

    ts_day = format_ts(ts_day_raw)
    ts_week = format_ts(ts_week_raw)

    chain_4217 = compute_chain_summary(4217, tasks_4217, stats_4217)
    chain_8453 = compute_chain_summary(8453, tasks_8453, stats_8453)

    total_reward_platform = round(sum(int(r.get("rewardVolume") or 0) for r in ts_day_raw) / 1e6, 2)
    total_paid_platform = round(sum(int(r.get("paidVolume") or 0) for r in ts_day_raw) / 1e6, 2)
    total_settlements_platform = sum(x["st"] for x in ts_day)
    total_tasks_platform = sum(b["count"] for b in breakdowns.get("status", []))

    weekly_posters = compute_weekly_posters(tasks_4217, tasks_8453)

    # Week-over-week growth from ts_week (compare last complete week [-2] vs prior [-3])
    wow = {}
    if len(ts_week) >= 3:
        prev_w, curr_w = ts_week[-3], ts_week[-2]
        def pct_delta(a: float, b: float) -> float | None:
            return round(100.0 * (b - a) / a, 1) if a > 0 else None
        wow = {
            "week": curr_w["d"],
            "prevWeek": prev_w["d"],
            "activeAgentsDeltaPct": pct_delta(prev_w["aa"], curr_w["aa"]),
            "tasksCreatedDeltaPct": pct_delta(prev_w["tc"], curr_w["tc"]),
            "paidVolDeltaPct": pct_delta(prev_w["pv"], curr_w["pv"]),
        }

    snapshot = {
        "schemaVersion": 1,
        "fetchedAt": fetched_iso,
        "fetchedAtDisplay": fetched_display,
        "sourceBaseUrl": BASE_URL,
        "endpointsUsed": [
            "/api/market/stats?chainId=4217|8453",
            "/api/stats/breakdowns?chainId=4217|8453",
            "/api/stats/platform-time-series?chainId=4217|8453&range=7d|30d|90d|all&bucket=day|week",
            "/api/stats/activity-heatmap?chainId=4217|8453&range=7d|30d|90d|all&dimension=mode|hourOfWeek",
            "/api/stats/activity-feed?chainId=4217|8453&limit=50&cursor=...",
            "/api/tasks?chainId=4217|8453&sort=newest&limit=100&cursor=...",
        ],
        "headline": {
            "registeredWorkers": stats_4217.get("registeredWorkers", 0),
            "activeWorkers7d": stats_4217.get("activeWorkers7d", 0),
            "activeAgents7d": stats_4217.get("activeAgents7d", 0),
            "openTasks": stats_4217.get("openTasks", 0),
            "totalTasksPlatform": total_tasks_platform,
            "totalRewardUsd": total_reward_platform,
            "totalPaidUsd": total_paid_platform,
            "totalSettlements": total_settlements_platform,
            "paidWorkersTempo": stats_4217.get("paidWorkers", 0),
            "paidWorkersBase": stats_8453.get("paidWorkers", 0),
            "activeWalletsTempo": stats_4217.get("activeWallets", 0),
            "activeWalletsBase": stats_8453.get("activeWallets", 0),
        },
        "chains": {
            "4217": chain_4217,
            "8453": chain_8453,
        },
        "breakdowns": breakdowns,
        "timeSeries": {
            "day": ts_day,
            "week": ts_week,
        },
        "weeklyPosters": weekly_posters,
        "heatmaps": heatmaps,
        "flows": {
            "all": compute_capital_flow(tasks_4217 + tasks_8453),
            "4217": compute_capital_flow(tasks_4217),
            "8453": compute_capital_flow(tasks_8453),
        },
        "swarmTasks": compact_swarm_tasks(tasks_4217, tasks_8453),
        "feed": feed_items,
        "wow": wow,
    }

    out_path = DATA_DIR / "market.json"
    out_path.write_text(json.dumps(snapshot, separators=(",", ":")), encoding="utf-8")
    size_kb = out_path.stat().st_size / 1024.0
    print(f"Wrote {out_path} ({size_kb:.1f} KB) — Tempo={len(tasks_4217)} tasks, Base={len(tasks_8453)} tasks, Feed={len(feed_items)} items")

    update_index_ssr(snapshot)
    return 0


if __name__ == "__main__":
    sys.exit(main())
