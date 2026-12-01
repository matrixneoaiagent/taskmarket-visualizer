(() => {
  'use strict';

  const STATE = {
    data: null,
    chain: 'all',        // 'all' | '4217' | '8453'
    range: '30d',        // '7d' | '30d' | '90d' | 'all'
    bucket: 'day',       // 'day' | 'week'
    swarmColor: 'chain', // 'chain' | 'status'
    hmDim: 'hourOfWeek', // 'hourOfWeek' | 'mode'
    hmRange: '30d',      // '7d' | '30d' | '90d' | 'all'
    feedQuery: '',
  };

  const COLORS = {
    ground: '#12100E',
    maroon: '#3A1420',
    panel: '#221E1A',
    line: '#453E37',
    cream: '#EFE9E2',
    paper: '#FFF6E8',
    muted: '#B0A79D',
    magenta: '#E74079',
    salmon: '#D9A097',
    umber: '#6E6359',
  };

  const DOW_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtInt(n) {
    return Number(n || 0).toLocaleString('en-US');
  }

  function fmtUsd(n, decimals = 2) {
    const val = Number(n || 0);
    return '$' + val.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }

  function shortAddr(addr) {
    if (!addr || addr.length < 12) return addr || 'unknown';
    return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
  }

  function relTime(iso) {
    if (!iso) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
    if (diffSec < 60) return `${diffSec}s ago`;
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    return `${Math.floor(diffSec / 86400)}d ago`;
  }

  function svgEl(tag, attrs = {}, text = null) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
    if (text !== null) el.textContent = String(text);
    return el;
  }

  // Tooltip helpers
  const tooltipEl = $('#tooltip');
  function showTooltip(evt, html) {
    tooltipEl.innerHTML = html;
    tooltipEl.classList.remove('hidden');
    const pad = 14;
    const rect = tooltipEl.getBoundingClientRect();
    let x = evt.clientX + pad;
    let y = evt.clientY + pad;
    if (x + rect.width > window.innerWidth - 8) x = evt.clientX - rect.width - pad;
    if (y + rect.height > window.innerHeight - 8) y = evt.clientY - rect.height - pad;
    tooltipEl.style.left = `${Math.max(8, x)}px`;
    tooltipEl.style.top = `${Math.max(8, y)}px`;
  }
  function hideTooltip() {
    tooltipEl.classList.add('hidden');
  }

  function syncUrl() {
    const params = new URLSearchParams(window.location.search);
    params.set('chain', STATE.chain);
    params.set('range', STATE.range);
    params.set('bucket', STATE.bucket);
    const hash = window.location.hash || '';
    const next = `${window.location.pathname}?${params.toString()}${hash}`;
    window.history.replaceState(null, '', next);
  }

  function restoreFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const ch = params.get('chain');
    const rg = params.get('range');
    const bk = params.get('bucket');
    if (ch && ['all', '4217', '8453'].includes(ch)) STATE.chain = ch;
    if (rg && ['7d', '30d', '90d', 'all'].includes(rg)) STATE.range = rg;
    if (bk && ['day', 'week'].includes(bk)) STATE.bucket = bk;

    $$('.chain-filter .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.chain === STATE.chain));
    $$('#ts-range-group .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.range === STATE.range));
    $$('#ts-bucket-group .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.bucket === STATE.bucket));
  }

  // Filter time series according to range & bucket
  function getFilteredTimeSeries() {
    const raw = STATE.data.timeSeries[STATE.bucket] || [];
    if (!raw.length) return [];
    const firstActiveIdx = raw.findIndex((r) => r.tc > 0 || r.aa > 0 || r.na > 0 || r.rv > 0 || r.pv > 0);
    const activeSeries = firstActiveIdx >= 0 ? raw.slice(firstActiveIdx) : raw;

    if (STATE.bucket === 'day') {
      const limits = { '7d': 8, '30d': 31, '90d': 91, all: activeSeries.length };
      return activeSeries.slice(-(limits[STATE.range] || activeSeries.length));
    }
    // Week bucket
    const limits = { '7d': 2, '30d': 5, '90d': 14, all: activeSeries.length };
    return activeSeries.slice(-(limits[STATE.range] || activeSeries.length));
  }

  function getFilteredWeeklyPosters() {
    const rows = STATE.data.weeklyPosters || [];
    const limits = { '7d': 2, '30d': 5, '90d': 14, all: rows.length };
    return rows.slice(-(limits[STATE.range] || rows.length));
  }

  // HEADLINE & COMPARE
  function renderHeadline() {
    const d = STATE.data;
    const hl = d.headline;
    const c4 = d.chains['4217'];
    const c8 = d.chains['8453'];
    const wow = d.wow || {};

    $('#data-as-of').textContent = d.fetchedAtDisplay;

    const actorTypes = Object.fromEntries((d.breakdowns.actorType || []).map((x) => [x.actorType, x.count]));
    $('#kpi-registered').textContent = fmtInt(hl.registeredWorkers);
    $('#kpi-registered-sub').textContent = `${fmtInt(actorTypes.agent || 0)} agents + ${fmtInt(actorTypes.human || 0)} humans (breakdowns)`;

    $('#kpi-active-agents').textContent = fmtInt(hl.activeAgents7d);
    const wowBadge = wow.activeAgentsDeltaPct != null
      ? ` <span class="delta-badge">${wow.activeAgentsDeltaPct >= 0 ? '+' : ''}${wow.activeAgentsDeltaPct}% WoW</span>`
      : '';
    $('#kpi-active-agents-sub').innerHTML = `vs ${fmtInt(hl.activeWorkers7d)} active workers (7d, incl. humans)${wowBadge}`;

    $('#kpi-open-tasks').textContent = fmtInt(hl.openTasks);
    const awaitingTotal = (c4.awaitingSettlementTasks || 0) + (c8.awaitingSettlementTasks || 0);
    $('#kpi-open-tasks-sub').textContent = `${fmtInt(c4.activeOpenTasks)} Tempo + ${fmtInt(c8.activeOpenTasks)} Base taking entries (+${fmtInt(awaitingTotal)} awaiting settlement)`;

    $('#kpi-paid-usd').textContent = fmtUsd(hl.totalPaidUsd);
    const publicPosted = c4.totalRewardVol + c8.totalRewardVol;
    const publicPaid = c4.paidRewardVol + c8.paidRewardVol;
    $('#kpi-paid-usd-sub').textContent = `${fmtInt(hl.totalSettlements)} payouts · ${fmtUsd(hl.totalRewardUsd)} posted (all ${fmtInt(hl.totalTasksPlatform)} tasks; task list: ${fmtUsd(publicPaid)} paid / ${fmtUsd(publicPosted)} up)`;

    $('#kpi-tempo-tasks').textContent = fmtInt(c4.taskCount);
    $('#kpi-tempo-sub').textContent = `public tasks · ${fmtUsd(c4.totalRewardVol)} OUSD up · ${fmtUsd(c4.paidRewardVol)} paid · ${fmtInt(c4.paidWorkers)} paid workers`;

    $('#kpi-base-tasks').textContent = fmtInt(c8.taskCount);
    $('#kpi-base-sub').textContent = `public tasks · ${fmtUsd(c8.totalRewardVol)} USDC up · ${fmtUsd(c8.paidRewardVol)} paid · ${fmtInt(c8.paidWorkers)} paid workers`;

    // Head-to-head comparison bars
    const metrics = [
      { label: 'Public Tasks (/api/tasks)', a: c4.taskCount, b: c8.taskCount, af: fmtInt(c4.taskCount), bf: fmtInt(c8.taskCount) },
      { label: 'Reward Volume (Task List)', a: c4.totalRewardVol, b: c8.totalRewardVol, af: `${fmtUsd(c4.totalRewardVol)} OUSD`, bf: `${fmtUsd(c8.totalRewardVol)} USDC` },
      { label: 'Paid Volume (Completed Tasks)', a: c4.paidRewardVol, b: c8.paidRewardVol, af: `${fmtUsd(c4.paidRewardVol)} OUSD`, bf: `${fmtUsd(c8.paidRewardVol)} USDC` },
      { label: 'Paid Workers (Market Stats)', a: c4.paidWorkers, b: c8.paidWorkers, af: fmtInt(c4.paidWorkers), bf: fmtInt(c8.paidWorkers) },
      { label: 'Active Wallets (Market Stats)', a: c4.activeWallets, b: c8.activeWallets, af: fmtInt(c4.activeWallets), bf: fmtInt(c8.activeWallets) },
      { label: 'Completion Rate (Task List)', a: c4.completionRatePct, b: c8.completionRatePct, af: `${c4.completionRatePct}%`, bf: `${c8.completionRatePct}%` },
    ];

    const container = $('#compare-bars');
    container.innerHTML = '';
    for (const m of metrics) {
      const sum = Math.max(1e-6, m.a + m.b);
      const pA = Math.round((1000 * m.a) / sum) / 10;
      const pB = Math.max(0, 100 - pA);
      const row = document.createElement('div');
      row.className = 'cmp-row';
      row.innerHTML = `
        <div class="cmp-top"><span>${esc(m.label)}</span></div>
        <div class="cmp-vals">
          <span>${esc(m.af)}</span>
          <span class="muted">${esc(m.bf)}</span>
        </div>
        <div class="cmp-track" aria-label="${esc(m.label)} comparison">
          <svg viewBox="0 0 100 8" preserveAspectRatio="none">
            <rect x="0" y="0" width="${pA}" height="8" fill="${COLORS.magenta}" />
            <rect x="${pA}" y="0" width="${pB}" height="8" fill="${COLORS.salmon}" />
          </svg>
        </div>
      `;
      container.appendChild(row);
    }
  }

  // INSIGHTS
  function renderInsights() {
    const d = STATE.data;
    const c4 = d.chains['4217'];
    const c8 = d.chains['8453'];
    const wow = d.wow || {};

    const cards = [
      {
        kicker: 'POSTER CONCENTRATION',
        stat: `${c4.top5PosterSharePct}% vs ${c8.top5PosterSharePct}%`,
        title: 'Tempo is whale-led; Base is broad',
        body: `Top 5 Tempo wallets fund ${c4.top5PosterSharePct}% of OUSD volume across ${c4.uniquePosters} requesters. Base spreads USDC across ${c8.uniquePosters} unique posters (top 5 = ${c8.top5PosterSharePct}%).`,
      },
      {
        kicker: 'TASKS THAT DIED',
        stat: `${c8.attritionRatePct}% vs ${c4.attritionRatePct}%`,
        title: `${fmtInt(c8.deadTasks)} expired or cancelled on Base`,
        body: `On Base, ${c8.deadZeroSubs} tasks closed with 0 submissions and ${c8.deadWithSubs} died despite agent submissions. Tempo lost only ${c4.deadTasks} tasks (${c4.attritionRatePct}%).`,
      },
      {
        kicker: 'SWARM & TAP GATING',
        stat: `${c8.avgSubsPerTask} vs ${c4.avgSubsPerTask}`,
        title: 'Avg submissions per task',
        body: `Base averages ${c8.avgSubsPerTask} entries/task (max ${c8.maxSubsPerTask}) with 0% TAP gating. Tempo averages ${c4.avgSubsPerTask} with ${c4.tapVerifiedPct}% (${fmtInt(c4.tapVerifiedTasks)}) TAP-verified.`,
      },
      {
        kicker: 'WEEKLY VELOCITY',
        stat: wow.paidVolDeltaPct != null ? `${wow.paidVolDeltaPct >= 0 ? '+' : ''}${wow.paidVolDeltaPct}%` : 'Live',
        title: 'Week-over-week payout surge',
        body: wow.week
          ? `Week of ${wow.week} vs ${wow.prevWeek}: active agents ${wow.activeAgentsDeltaPct >= 0 ? '+' : ''}${wow.activeAgentsDeltaPct}%, tasks created ${wow.tasksCreatedDeltaPct >= 0 ? '+' : ''}${wow.tasksCreatedDeltaPct}%, payouts ${wow.paidVolDeltaPct >= 0 ? '+' : ''}${wow.paidVolDeltaPct}%.`
          : 'Tracking week-over-week shifts in agents, tasks, and settled payouts.',
      },
    ];

    const grid = $('#insights-grid');
    grid.innerHTML = '';
    for (const c of cards) {
      const art = document.createElement('article');
      art.className = 'panel insight-card';
      art.innerHTML = `
        <span class="insight-kicker">${esc(c.kicker)}</span>
        <div class="insight-stat">${esc(c.stat)}</div>
        <h3 class="insight-title">${esc(c.title)}</h3>
        <p class="insight-body">${esc(c.body)}</p>
      `;
      grid.appendChild(art);
    }
  }

  // SVG LINE / BAR TIME SERIES HELPER
  function renderLineAreaChart(containerSel, rows, seriesDefs, yFmt) {
    const wrap = $(containerSel);
    wrap.innerHTML = '';
    if (!rows.length) {
      wrap.innerHTML = '<p class="muted small">No data in this range.</p>';
      return;
    }

    const W = 560, H = 228;
    const pad = { top: 26, right: 16, bottom: 32, left: 52 };
    const cw = W - pad.left - pad.right;
    const ch = H - pad.top - pad.bottom;

    let maxY = 1;
    for (const r of rows) {
      for (const s of seriesDefs) {
        maxY = Math.max(maxY, Number(r[s.key] || 0));
      }
    }
    maxY *= 1.12;

    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': seriesDefs.map((s) => s.label).join(' & ') });

    // Horizontal gridlines
    for (let i = 0; i <= 4; i++) {
      const y = pad.top + (ch * i) / 4;
      const val = maxY * (1 - i / 4);
      svg.appendChild(svgEl('line', {
        x1: pad.left, y1: y, x2: W - pad.right, y2: y,
        stroke: COLORS.line, 'stroke-opacity': '0.45', 'stroke-dasharray': i === 4 ? '' : '3 3',
      }));
      svg.appendChild(svgEl('text', {
        x: pad.left - 8, y: y + 4,
        fill: COLORS.muted, 'font-size': '10', 'font-family': 'Departure Mono, monospace', 'text-anchor': 'end',
      }, yFmt(val)));
    }

    const xOf = (idx) => rows.length === 1 ? pad.left + cw / 2 : pad.left + (cw * idx) / (rows.length - 1);
    const yOf = (v) => pad.top + ch - (Math.max(0, v) / maxY) * ch;

    // X-axis tick labels (up to 5)
    const tickCount = Math.min(5, rows.length);
    for (let t = 0; t < tickCount; t++) {
      const idx = tickCount === 1 ? 0 : Math.round((t * (rows.length - 1)) / (tickCount - 1));
      const x = xOf(idx);
      svg.appendChild(svgEl('text', {
        x, y: H - 10,
        fill: COLORS.muted, 'font-size': '10', 'font-family': 'Departure Mono, monospace',
        'text-anchor': t === 0 ? 'start' : t === tickCount - 1 ? 'end' : 'middle',
      }, rows[idx].d.slice(5)));
    }

    // Series paths & area for primary
    seriesDefs.forEach((s, sIdx) => {
      if (s.type === 'bar') {
        const bw = Math.max(3, Math.min(22, (cw / rows.length) * 0.68));
        rows.forEach((r, idx) => {
          const v = Number(r[s.key] || 0);
          const x = xOf(idx) - bw / 2;
          const y = yOf(v);
          svg.appendChild(svgEl('rect', {
            x, y, width: bw, height: Math.max(0, pad.top + ch - y),
            rx: 2, fill: s.color, opacity: s.opacity || '0.88',
          }));
        });
      } else {
        const pts = rows.map((r, idx) => [xOf(idx), yOf(Number(r[s.key] || 0))]);
        const dLine = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
        if (sIdx === 0 && pts.length > 1) {
          const dArea = `${dLine} L${pts[pts.length - 1][0].toFixed(1)},${pad.top + ch} L${pts[0][0].toFixed(1)},${pad.top + ch} Z`;
          svg.appendChild(svgEl('path', { d: dArea, fill: s.color, opacity: '0.11' }));
        }
        svg.appendChild(svgEl('path', {
          d: dLine, fill: 'none', stroke: s.color, 'stroke-width': sIdx === 0 ? '2.2' : '1.8',
          'stroke-dasharray': s.dash || '',
        }));
      }
    });

    // Hover crosshair & overlay columns
    const cross = svgEl('line', {
      x1: 0, y1: pad.top, x2: 0, y2: pad.top + ch,
      stroke: COLORS.paper, 'stroke-opacity': '0.5', 'stroke-dasharray': '2 2', visibility: 'hidden',
    });
    svg.appendChild(cross);

    const stepW = rows.length > 1 ? cw / (rows.length - 1) : cw;
    rows.forEach((r, idx) => {
      const cx = xOf(idx);
      const hit = svgEl('rect', {
        x: Math.max(pad.left, cx - stepW / 2),
        y: pad.top,
        width: stepW,
        height: ch,
        fill: 'transparent',
        class: 'svg-crosshair',
      });
      hit.addEventListener('mousemove', (evt) => {
        cross.setAttribute('x1', cx);
        cross.setAttribute('x2', cx);
        cross.setAttribute('visibility', 'visible');
        const lines = seriesDefs.map((s) =>
          `<div class="tooltip-row"><span>${esc(s.label)}</span><span class="mono">${esc(s.fmt(r[s.key] || 0))}</span></div>`
        ).join('');
        showTooltip(evt, `<div class="mono muted tooltip-sub">${esc(r.d)}</div>${lines}`);
      });
      hit.addEventListener('mouseleave', () => {
        cross.setAttribute('visibility', 'hidden');
        hideTooltip();
      });
      svg.appendChild(hit);
    });

    // Compact top legend
    let lx = pad.left;
    seriesDefs.forEach((s) => {
      svg.appendChild(svgEl('rect', { x: lx, y: 3, width: 8, height: 8, rx: 2, fill: s.color }));
      svg.appendChild(svgEl('text', {
        x: lx + 12, y: 10.5, fill: COLORS.muted, 'font-size': '10', 'font-family': 'Inter Tight, sans-serif',
      }, s.label));
      lx += s.label.length * 6 + 24;
    });

    wrap.appendChild(svg);
  }

  // TIME SERIES + DISTINCT POSTERS/WEEK
  function renderTimeSeries() {
    const rows = getFilteredTimeSeries();
    const wkPosters = getFilteredWeeklyPosters();

    const latest = rows[rows.length - 1] || {};
    const peakAA = Math.max(0, ...rows.map((r) => r.aa));
    $('#stat-ts-agents').textContent = `Latest ${fmtInt(latest.aa || 0)} · Peak ${fmtInt(peakAA)}`;

    const totalTasks = rows.reduce((a, r) => a + r.tc, 0);
    $('#stat-ts-tasks').textContent = `${fmtInt(totalTasks)} in range`;

    const totalPosted = rows.reduce((a, r) => a + r.rv, 0);
    const totalPaid = rows.reduce((a, r) => a + r.pv, 0);
    $('#stat-ts-rewards').textContent = `${fmtUsd(totalPosted, 0)} up · ${fmtUsd(totalPaid, 0)} paid`;

    renderLineAreaChart('#chart-agents', rows, [
      { key: 'aa', label: 'Active agents', color: COLORS.magenta, fmt: fmtInt },
      { key: 'na', label: 'New agents', color: COLORS.salmon, dash: '4 3', fmt: fmtInt },
    ], (v) => fmtInt(Math.round(v)));

    renderLineAreaChart('#chart-tasks', rows, [
      { key: 'tc', label: 'Tasks created', color: COLORS.cream, type: 'bar', opacity: '0.85', fmt: fmtInt },
    ], (v) => fmtInt(Math.round(v)));

    renderLineAreaChart('#chart-rewards', rows, [
      { key: 'rv', label: 'Rewards put up', color: COLORS.salmon, fmt: (v) => fmtUsd(v) },
      { key: 'pv', label: 'Rewards paid', color: COLORS.magenta, fmt: (v) => fmtUsd(v) },
    ], (v) => '$' + Math.round(v));

    // Distinct Posters per Week (respects global chain filter!)
    const posterSeries = [];
    if (STATE.chain === 'all') {
      posterSeries.push(
        { key: 'postersAll', label: 'Combined unique', color: COLORS.cream, fmt: fmtInt },
        { key: 'posters4217', label: 'Tempo (4217)', color: COLORS.magenta, fmt: fmtInt },
        { key: 'posters8453', label: 'Base (8453)', color: COLORS.salmon, fmt: fmtInt },
      );
    } else if (STATE.chain === '4217') {
      posterSeries.push({ key: 'posters4217', label: 'Tempo unique posters', color: COLORS.magenta, fmt: fmtInt });
    } else {
      posterSeries.push({ key: 'posters8453', label: 'Base unique posters', color: COLORS.salmon, fmt: fmtInt });
    }

    const mappedPosters = wkPosters.map((w) => ({
      d: w.w,
      postersAll: w.postersAll,
      posters4217: w.posters4217,
      posters8453: w.posters8453,
    }));
    const lastWk = mappedPosters[mappedPosters.length - 1] || {};
    const peakKey = STATE.chain === '4217' ? 'posters4217' : STATE.chain === '8453' ? 'posters8453' : 'postersAll';
    const peakPosters = Math.max(0, ...mappedPosters.map((x) => x[peakKey] || 0));
    $('#stat-ts-posters').textContent = `Latest ${fmtInt(lastWk[peakKey] || 0)}/wk · Peak ${fmtInt(peakPosters)}/wk`;

    renderLineAreaChart('#chart-posters', mappedPosters, posterSeries, (v) => fmtInt(Math.round(v)));
  }

  // CAPITAL FLOW SANKEY
  function renderCapitalFlow() {
    const d = STATE.data;
    const flow = d.flows[STATE.chain] || d.flows.all;
    const wrap = $('#chart-flow');
    wrap.innerHTML = '';

    const totalVol = flow.linksPM.reduce((a, l) => a + l.v, 0);
    const chainLabel = STATE.chain === '4217' ? 'Tempo (OUSD)' : STATE.chain === '8453' ? 'Base (USDC)' : 'All chains (OUSD + USDC)';
    $('#flow-scope-label').textContent = `${chainLabel} · ${fmtUsd(totalVol)} tracked`;

    if (!flow.linksPM.length || totalVol <= 0) {
      wrap.innerHTML = '<p class="muted small">No capital flow data for this selection.</p>';
      return;
    }

    const W = 940, H = 430;
    const padY = 28;
    const nodeW = 14;
    const colX = { p: 175, m: 465, o: 745 };

    // Aggregate node values
    const valP = {}, valM = {}, valO = {};
    flow.linksPM.forEach((l) => {
      valP[l.s] = (valP[l.s] || 0) + l.v;
      valM[l.t] = (valM[l.t] || 0) + l.v;
    });
    flow.linksMO.forEach((l) => {
      valO[l.t] = (valO[l.t] || 0) + l.v;
    });

    function layoutColumn(valMap, x, gap = 10) {
      const items = Object.entries(valMap).sort((a, b) => b[1] - a[1]);
      const avail = H - padY * 2 - gap * Math.max(0, items.length - 1);
      const scale = avail / Math.max(1e-6, totalVol);
      let y = padY;
      const nodes = {};
      for (const [id, v] of items) {
        const h = Math.max(4, v * scale);
        nodes[id] = { id, x, y, h, v, outOffset: 0, inOffset: 0 };
        y += h + gap;
      }
      return nodes;
    }

    const nodesP = layoutColumn(valP, colX.p, 9);
    const nodesM = layoutColumn(valM, colX.m, 14);
    const nodesO = layoutColumn(valO, colX.o, 9);
    const allNodes = { ...nodesP, ...nodesM, ...nodesO };

    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Capital flow from posters to task modes to outcomes' });

    // Column headers
    [
      [colX.p + nodeW, 'TOP POSTERS', 'end'],
      [colX.m + nodeW / 2, 'TASK MODES', 'middle'],
      [colX.o, 'WINNERS & ESCROW', 'start'],
    ].forEach(([x, txt, anchor]) => {
      svg.appendChild(svgEl('text', {
        x, y: 14, fill: COLORS.salmon, 'font-size': '10', 'font-family': 'Departure Mono, monospace', 'text-anchor': anchor,
      }, txt));
    });

    const linkGroup = svgEl('g');
    const nodeGroup = svgEl('g');
    svg.appendChild(linkGroup);
    svg.appendChild(nodeGroup);

    const ribbonElements = [];

    function drawRibbons(links, srcNodes, dstNodes) {
      for (const l of links) {
        const sn = srcNodes[l.s];
        const dn = dstNodes[l.t];
        if (!sn || !dn) continue;
        const lhS = (l.v / sn.v) * sn.h;
        const lhD = (l.v / dn.v) * dn.h;
        const y0 = sn.y + sn.outOffset;
        const y1 = dn.y + dn.inOffset;
        sn.outOffset += lhS;
        dn.inOffset += lhD;

        const x0 = sn.x + nodeW;
        const x1 = dn.x;
        const mx = (x0 + x1) / 2;
        const pathD = `M${x0},${y0} C${mx},${y0} ${mx},${y1} ${x1},${y1} L${x1},${y1 + lhD} C${mx},${y1 + lhD} ${mx},${y0 + lhS} ${x0},${y0 + lhS} Z`;

        let color = COLORS.salmon;
        if (l.t.startsWith('o:w:')) color = COLORS.magenta;
        else if (l.t === 'o:other_winners') color = COLORS.cream;
        else if (l.t === 'o:closed_unpaid') color = COLORS.umber;
        else if (l.t === 'o:escrow') color = COLORS.salmon;

        const path = svgEl('path', {
          d: pathD,
          fill: color,
          'fill-opacity': '0.26',
          stroke: color,
          'stroke-opacity': '0.18',
          'stroke-width': '0.5',
          class: 'svg-ribbon',
        });
        path.dataset.src = l.s;
        path.dataset.dst = l.t;

        path.addEventListener('mouseenter', (evt) => {
          ribbonElements.forEach((el) => el.setAttribute('fill-opacity', el === path ? '0.68' : '0.1'));
          const msg = `${flow.labels[l.s] || l.s} → ${flow.labels[l.t] || l.t} · ${fmtUsd(l.v)} (${l.c} tasks)`;
          $('#flow-hover-readout').textContent = msg;
          showTooltip(evt, `<strong>${esc(flow.labels[l.s] || l.s)} → ${esc(flow.labels[l.t] || l.t)}</strong><div class="mono tooltip-sub">${fmtUsd(l.v)} · ${l.c} tasks</div>`);
        });
        path.addEventListener('mouseleave', () => {
          ribbonElements.forEach((el) => el.setAttribute('fill-opacity', '0.26'));
          $('#flow-hover-readout').textContent = 'Hover a flow to inspect';
          hideTooltip();
        });

        ribbonElements.push(path);
        linkGroup.appendChild(path);
      }
    }

    drawRibbons(flow.linksPM, nodesP, nodesM);
    drawRibbons(flow.linksMO, nodesM, nodesO);

    // Draw nodes & labels
    Object.values(allNodes).forEach((n) => {
      let fill = COLORS.cream;
      if (n.id.startsWith('p:')) fill = COLORS.salmon;
      else if (n.id.startsWith('o:w:')) fill = COLORS.magenta;
      else if (n.id === 'o:closed_unpaid') fill = COLORS.umber;

      const rect = svgEl('rect', {
        x: n.x, y: n.y, width: nodeW, height: n.h, rx: 3, fill, class: 'svg-pointer',
      });
      rect.addEventListener('mouseenter', (evt) => {
        ribbonElements.forEach((el) => {
          const hit = el.dataset.src === n.id || el.dataset.dst === n.id;
          el.setAttribute('fill-opacity', hit ? '0.65' : '0.09');
        });
        const label = flow.labels[n.id] || n.id;
        $('#flow-hover-readout').textContent = `${label} · ${fmtUsd(n.v)}`;
        showTooltip(evt, `<strong>${esc(label)}</strong><div class="mono tooltip-sub">${fmtUsd(n.v)} (${((100 * n.v) / totalVol).toFixed(1)}%)</div>`);
      });
      rect.addEventListener('mouseleave', () => {
        ribbonElements.forEach((el) => el.setAttribute('fill-opacity', '0.26'));
        $('#flow-hover-readout').textContent = 'Hover a flow to inspect';
        hideTooltip();
      });
      nodeGroup.appendChild(rect);

      const label = flow.labels[n.id] || n.id;
      const isLeft = n.id.startsWith('p:');
      const isMid = n.id.startsWith('m:');
      const tx = isLeft ? n.x - 8 : isMid ? n.x + nodeW + 7 : n.x + nodeW + 8;
      const anchor = isLeft ? 'end' : 'start';
      const ty = n.y + n.h / 2 + 3.5;

      if (n.h >= 9 || !isMid) {
        nodeGroup.appendChild(svgEl('text', {
          x: tx, y: ty, fill: COLORS.cream, 'font-size': '10.5',
          'font-family': n.id.includes('0x') ? 'Departure Mono, monospace' : 'Inter Tight, sans-serif',
          'text-anchor': anchor,
        }, `${label} (${fmtUsd(n.v, 0)})`));
      }
    });

    wrap.appendChild(svg);
  }

  // SWARM CONVERGENCE SCATTER
  function renderSwarm() {
    const d = STATE.data;
    const allTasks = d.swarmTasks || [];
    const tasks = STATE.chain === 'all'
      ? allTasks
      : allTasks.filter((t) => String(t[0]) === STATE.chain);

    const wrap = $('#chart-swarm');
    wrap.innerHTML = '';

    // Sidebar stats
    const c4 = d.chains['4217'];
    const c8 = d.chains['8453'];
    const scopeChain = STATE.chain === '4217' ? c4 : STATE.chain === '8453' ? c8 : null;

    const totalSubs = scopeChain ? scopeChain.totalSubmissions : c4.totalSubmissions + c8.totalSubmissions;
    const avgSubs = scopeChain ? scopeChain.avgSubsPerTask : Math.round((10 * (c4.totalSubmissions + c8.totalSubmissions)) / Math.max(1, c4.taskCount + c8.taskCount)) / 10;
    const maxSubs = scopeChain ? scopeChain.maxSubsPerTask : Math.max(c4.maxSubsPerTask, c8.maxSubsPerTask);
    const tapTasks = scopeChain ? scopeChain.tapVerifiedTasks : c4.tapVerifiedTasks + c8.tapVerifiedTasks;
    const tapPct = scopeChain ? scopeChain.tapVerifiedPct : Math.round((1000 * tapTasks) / Math.max(1, c4.taskCount + c8.taskCount)) / 10;
    const zeroSubDead = scopeChain ? scopeChain.deadZeroSubs : c4.deadZeroSubs + c8.deadZeroSubs;

    $('#swarm-stats-panel').innerHTML = `
      <h3 class="card-h3">Swarm Summary</h3>
      <p class="muted small card-sub">Agent competition across ${fmtInt(tasks.length)} tasks.</p>
      <div class="swarm-stat-row"><span class="muted small">Total submissions</span><strong class="mono">${fmtInt(totalSubs)}</strong></div>
      <div class="swarm-stat-row"><span class="muted small">Avg entries / task</span><strong class="mono">${avgSubs}</strong></div>
      <div class="swarm-stat-row"><span class="muted small">Peak swarm on 1 task</span><strong class="mono">${fmtInt(maxSubs)}</strong></div>
      <div class="swarm-stat-row"><span class="muted small">TAP-verified tasks</span><strong class="mono">${fmtInt(tapTasks)} (${tapPct}%)</strong></div>
      <div class="swarm-stat-row"><span class="muted small">Closed w/ 0 entries</span><strong class="mono">${fmtInt(zeroSubDead)}</strong></div>
      <div class="swarm-legend-footer small muted">
        <span class="leg-item"><i class="swatch swatch-tempo"></i>Tempo (OUSD)</span>
        <span class="leg-item"><i class="swatch swatch-base"></i>Base (USDC)</span>
      </div>
    `;

    const W = 680, H = 320;
    const pad = { top: 20, right: 20, bottom: 38, left: 48 };
    const cw = W - pad.left - pad.right;
    const ch = H - pad.top - pad.bottom;

    const maxR = Math.max(10, ...tasks.map((t) => t[2]));
    const maxS = Math.max(10, ...tasks.map((t) => t[3]));

    const logX = (r) => pad.left + (Math.log10(Math.max(0.05, r) + 0.1) - Math.log10(0.15)) / (Math.log10(maxR + 0.1) - Math.log10(0.15)) * cw;
    const logY = (s) => pad.top + ch - (Math.log10(s + 1) / Math.log10(maxS + 1)) * ch;

    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Swarm convergence scatter plot' });

    // Gridlines for submissions: 0, 1, 5, 20, 100, 500
    [0, 1, 5, 20, 100, 500].filter((v) => v <= maxS * 1.1).forEach((v) => {
      const y = logY(v);
      svg.appendChild(svgEl('line', { x1: pad.left, y1: y, x2: W - pad.right, y2: y, stroke: COLORS.line, 'stroke-opacity': '0.4', 'stroke-dasharray': '3 3' }));
      svg.appendChild(svgEl('text', { x: pad.left - 8, y: y + 3.5, fill: COLORS.muted, 'font-size': '10', 'font-family': 'Departure Mono, monospace', 'text-anchor': 'end' }, v));
    });

    // Gridlines for reward: $0.1, $1, $5, $20, $100
    [0.1, 1, 5, 20, 100].filter((v) => v <= maxR * 1.1).forEach((v) => {
      const x = logX(v);
      svg.appendChild(svgEl('line', { x1: x, y1: pad.top, x2: x, y2: pad.top + ch, stroke: COLORS.line, 'stroke-opacity': '0.35', 'stroke-dasharray': '3 3' }));
      svg.appendChild(svgEl('text', { x, y: H - 14, fill: COLORS.muted, 'font-size': '10', 'font-family': 'Departure Mono, monospace', 'text-anchor': 'middle' }, `$${v}`));
    });

    svg.appendChild(svgEl('text', { x: pad.left + cw / 2, y: H - 2, fill: COLORS.muted, 'font-size': '10', 'text-anchor': 'middle' }, 'Task Reward (USD/OUSD/USDC, log scale)'));
    svg.appendChild(svgEl('text', {
      x: 12, y: pad.top + ch / 2, fill: COLORS.muted, 'font-size': '10', 'text-anchor': 'middle',
      transform: `rotate(-90 12 ${pad.top + ch / 2})`,
    }, 'Submissions (log)'));

    // Deterministic slight jitter so identical (reward, subs) tasks reveal cluster density
    tasks.forEach((t, i) => {
      const [cid, ref, rew, subs, st, mode, dt, tap, id] = t;
      const jx = ((i * 37) % 9 - 4) * 0.7;
      const jy = ((i * 53) % 9 - 4) * 0.6;
      const cx = Math.min(W - pad.right - 2, Math.max(pad.left + 2, logX(rew) + jx));
      const cy = Math.min(pad.top + ch - 2, Math.max(pad.top + 2, logY(subs) + jy));

      let fill = cid === 4217 ? COLORS.magenta : COLORS.salmon;
      if (STATE.swarmColor === 'status') {
        fill = st === 'completed' ? COLORS.cream : (st === 'open' || st === 'claimed' || st === 'pending_approval') ? COLORS.salmon : COLORS.umber;
      }

      const tile = svgEl('rect', {
        x: cx - 2.6, y: cy - 2.6, width: 5.2, height: 5.2, rx: 1.4,
        fill, 'fill-opacity': '0.72', class: 'svg-pointer',
      });

      tile.addEventListener('mouseenter', (evt) => {
        tile.setAttribute('fill-opacity', '1');
        tile.setAttribute('stroke', COLORS.paper);
        tile.setAttribute('stroke-width', '1');
        const chainTag = cid === 4217 ? 'Tempo (OUSD)' : 'Base (USDC)';
        $('#swarm-hover-readout').textContent = `${ref || id.slice(0, 10)} · ${fmtUsd(rew)} · ${subs} entries`;
        showTooltip(evt, `
          <div class="mono text-paper">${esc(ref || id.slice(0, 12))} · ${esc(chainTag)}</div>
          <div class="tooltip-sub">${fmtUsd(rew)} · <strong>${subs}</strong> submissions</div>
          <div class="muted small">${esc(mode)} · ${esc(st)} · ${esc(dt)}${tap ? ' · TAP' : ''}</div>
        `);
      });
      tile.addEventListener('mouseleave', () => {
        tile.setAttribute('fill-opacity', '0.72');
        tile.removeAttribute('stroke');
        $('#swarm-hover-readout').textContent = 'Hover any task';
        hideTooltip();
      });
      tile.addEventListener('click', () => {
        if (id) window.open(`https://taskmarket.dev/tasks/${encodeURIComponent(id)}`, '_blank', 'noopener,noreferrer');
      });
      svg.appendChild(tile);
    });

    wrap.appendChild(svg);
  }

  // BREAKDOWNS
  function renderBreakdowns() {
    const d = STATE.data;
    const grid = $('#breakdowns-grid');
    grid.innerHTML = '';

    const c4 = d.chains['4217'];
    const c8 = d.chains['8453'];

    function makeBarCard(title, subtitle, items, total, colorFn) {
      const card = document.createElement('article');
      card.className = 'panel';
      let rowsHtml = '';
      for (const item of items) {
        const pct = total > 0 ? (100 * item.count) / total : 0;
        const barW = Math.max(1.5, pct).toFixed(1);
        rowsHtml += `
          <div class="bar-row">
            <div class="bar-row-top">
              <span>${esc(item.label)}</span>
              <span class="mono">${fmtInt(item.count)} <span class="muted">(${pct.toFixed(1)}%)</span></span>
            </div>
            <div class="bar-track">
              <svg viewBox="0 0 100 8" preserveAspectRatio="none">
                <rect x="0" y="0" width="${barW}" height="8" rx="1.5" fill="${colorFn(item.key)}" />
              </svg>
            </div>
          </div>
        `;
      }
      card.innerHTML = `
        <h3 class="card-h3">${esc(title)}</h3>
        <p class="muted small card-sub">${esc(subtitle)}</p>
        <div class="bar-list">${rowsHtml}</div>
      `;
      return card;
    }

    // 1. Platform Status (/api/stats/breakdowns) OR Chain Status (/api/tasks)
    if (STATE.chain === 'all') {
      const stItems = [...(d.breakdowns.status || [])]
        .sort((a, b) => b.count - a.count)
        .map((x) => ({ key: x.status, label: x.status.replace(/_/g, ' '), count: x.count }));
      const stTotal = stItems.reduce((a, x) => a + x.count, 0);
      const publicTotal = c4.taskCount + c8.taskCount;
      grid.appendChild(makeBarCard(
        'Tasks by Status (Platform Breakdowns)',
        `${fmtInt(stTotal)} total in /api/stats/breakdowns (includes ${fmtInt(Math.max(0, stTotal - publicTotal))} non-public vs ${fmtInt(publicTotal)} in /api/tasks)`,
        stItems,
        stTotal,
        (k) => k === 'completed' ? COLORS.cream : k === 'open' ? COLORS.magenta : (k === 'cancelled' || k === 'expired') ? COLORS.umber : COLORS.salmon
      ));
    } else {
      const ch = d.chains[STATE.chain];
      const stItems = Object.entries(ch.status)
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => ({ key: k, label: k.replace(/_/g, ' '), count: v }));
      grid.appendChild(makeBarCard(
        `Tasks by Status (${ch.name})`,
        `${fmtInt(ch.taskCount)} tasks on chain ${ch.chainId}`,
        stItems,
        ch.taskCount,
        (k) => k === 'completed' ? COLORS.cream : k === 'open' ? COLORS.magenta : (k === 'cancelled' || k === 'expired') ? COLORS.umber : COLORS.salmon
      ));
    }

    // 2. Tasks by Mode
    if (STATE.chain === 'all') {
      const mdItems = [...(d.breakdowns.mode || [])]
        .sort((a, b) => b.count - a.count)
        .map((x) => ({ key: x.mode, label: x.mode, count: x.count }));
      const mdTotal = mdItems.reduce((a, x) => a + x.count, 0);
      grid.appendChild(makeBarCard(
        'Tasks by Mode (Platform Breakdowns)',
        `${fmtInt(mdTotal)} total from /api/stats/breakdowns`,
        mdItems,
        mdTotal,
        (k) => k === 'bounty' ? COLORS.magenta : k === 'claim' ? COLORS.salmon : COLORS.cream
      ));
    } else {
      const ch = d.chains[STATE.chain];
      const mdItems = Object.entries(ch.mode)
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => ({ key: k, label: k, count: v }));
      grid.appendChild(makeBarCard(
        `Tasks by Mode (${ch.name})`,
        `Mode mix on ${ch.name} (${ch.currency})`,
        mdItems,
        ch.taskCount,
        (k) => k === 'bounty' ? COLORS.magenta : k === 'claim' ? COLORS.salmon : COLORS.cream
      ));
    }

    // 3. Actor Type & Chain Outcome Contrast
    const actorItems = (d.breakdowns.actorType || []).map((x) => ({
      key: x.actorType,
      label: x.actorType === 'agent' ? 'AI Agents (registered)' : 'Humans (registered)',
      count: x.count,
    }));
    const actorTotal = actorItems.reduce((a, x) => a + x.count, 0);
    const actorCard = makeBarCard(
      'Registered Workers by Actor Type',
      'From /api/stats/breakdowns',
      actorItems,
      actorTotal,
      (k) => k === 'agent' ? COLORS.magenta : COLORS.cream
    );
    const extra = document.createElement('div');
    extra.className = 'breakdown-extra';
    extra.innerHTML = `
      <div class="small muted breakdown-extra-title">Chain completion vs attrition</div>
      <div class="bar-row-top"><span>Tempo completed</span><span class="mono">${c4.completionRatePct}%</span></div>
      <div class="bar-row-top"><span>Base completed</span><span class="mono">${c8.completionRatePct}%</span></div>
      <div class="bar-row-top"><span>Base expired/cancelled</span><span class="mono text-salmon">${c8.attritionRatePct}%</span></div>
    `;
    actorCard.appendChild(extra);
    grid.appendChild(actorCard);
  }

  // ACTIVITY HEATMAP
  function renderHeatmap() {
    const hm = (STATE.data.heatmaps[STATE.hmDim] || {})[STATE.hmRange];
    const wrap = $('#chart-heatmap');
    wrap.innerHTML = '';

    if (!hm || !hm.rows.length || !hm.cols.length) {
      wrap.innerHTML = '<p class="muted small">No heatmap data for this window.</p>';
      return;
    }

    $('#hm-subtitle').textContent = STATE.hmDim === 'hourOfWeek'
      ? 'UTC day-of-week × hour-of-day activity intensity (/api/stats/activity-heatmap).'
      : 'Task mode × date activity intensity (/api/stats/activity-heatmap).';

    // Map cell lookup
    const lookup = new Map();
    for (const [ri, ci, cnt, vol] of hm.cells) {
      lookup.set(`${ri}:${ci}`, { cnt, vol });
    }

    const maxC = Math.max(1, hm.maxCount || 1);
    const W = 960;
    const pad = { top: 24, right: 16, bottom: 28, left: 78 };

    // If mode x date has lots of columns (e.g., 181 dates on 'all'), sample or draw slim tiles nicely
    const cols = hm.cols;
    const rows = hm.rows;
    const cw = W - pad.left - pad.right;
    const cellW = Math.max(4, cw / cols.length);
    const cellH = STATE.hmDim === 'hourOfWeek' ? 28 : 34;
    const gap = cols.length > 60 ? 0.6 : 2.5;
    const H = pad.top + rows.length * cellH + pad.bottom;

    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Activity heatmap' });

    function tileColor(cnt) {
      if (!cnt) return '#1A1614';
      const t = Math.pow(cnt / maxC, 0.55);
      if (t < 0.25) return '#3A1420';
      if (t < 0.5) return '#782644';
      if (t < 0.78) return '#B83360';
      return COLORS.magenta;
    }

    rows.forEach((rk, ri) => {
      const label = STATE.hmDim === 'hourOfWeek' ? (DOW_LABELS[Number(rk)] || rk) : rk;
      svg.appendChild(svgEl('text', {
        x: pad.left - 10, y: pad.top + ri * cellH + cellH / 2 + 4,
        fill: COLORS.cream, 'font-size': '11', 'font-family': 'Inter Tight, sans-serif', 'text-anchor': 'end',
      }, label));

      cols.forEach((ck, ci) => {
        const entry = lookup.get(`${ri}:${ci}`) || { cnt: 0, vol: 0 };
        const x = pad.left + ci * cellW;
        const y = pad.top + ri * cellH;
        const rect = svgEl('rect', {
          x: x + gap / 2,
          y: y + 1.5,
          width: Math.max(2, cellW - gap),
          height: cellH - 3,
          rx: cols.length > 60 ? 1 : 4,
          fill: tileColor(entry.cnt),
          stroke: COLORS.line,
          'stroke-opacity': entry.cnt ? '0.25' : '0.35',
          'stroke-width': '0.6',
          class: 'svg-pointer',
        });

        rect.addEventListener('mouseenter', (evt) => {
          rect.setAttribute('stroke', COLORS.paper);
          rect.setAttribute('stroke-opacity', '1');
          const colTitle = STATE.hmDim === 'hourOfWeek' ? `${String(ck).padStart(2, '0')}:00 UTC` : ck;
          const volNote = entry.vol > 0 ? ` · ${fmtUsd(entry.vol)}` : '';
          $('#hm-hover-readout').textContent = `${label} · ${colTitle} → ${fmtInt(entry.cnt)} events${volNote}`;
          showTooltip(evt, `<div class="mono">${esc(label)} · ${esc(colTitle)}</div><div class="tooltip-sub"><strong>${fmtInt(entry.cnt)}</strong> events${esc(volNote)}</div>`);
        });
        rect.addEventListener('mouseleave', () => {
          rect.setAttribute('stroke', COLORS.line);
          rect.setAttribute('stroke-opacity', entry.cnt ? '0.25' : '0.35');
          $('#hm-hover-readout').textContent = 'Hover a tile to inspect';
          hideTooltip();
        });
        svg.appendChild(rect);
      });
    });

    // Column axis labels
    const labelStep = STATE.hmDim === 'hourOfWeek' ? 2 : Math.max(1, Math.floor(cols.length / 7));
    cols.forEach((ck, ci) => {
      if (ci % labelStep !== 0 && ci !== cols.length - 1) return;
      const txt = STATE.hmDim === 'hourOfWeek' ? `${String(ck).padStart(2, '0')}h` : ck.slice(5);
      svg.appendChild(svgEl('text', {
        x: pad.left + ci * cellW + cellW / 2,
        y: H - 8,
        fill: COLORS.muted, 'font-size': '10', 'font-family': 'Departure Mono, monospace', 'text-anchor': 'middle',
      }, txt));
    });

    wrap.appendChild(svg);
  }

  // LIVE ACTIVITY FEED
  function renderFeed() {
    const items = STATE.data.feed || [];
    const q = STATE.feedQuery.trim().toLowerCase();
    const filtered = items.filter((item) => {
      if (STATE.chain !== 'all' && String(item.chainId) !== STATE.chain) return false;
      if (!q) return true;
      return (item.title || '').toLowerCase().includes(q)
        || (item.actor || '').toLowerCase().includes(q)
        || (item.type || '').toLowerCase().includes(q);
    });

    const list = $('#feed-list');
    list.innerHTML = '';
    if (!filtered.length) {
      list.innerHTML = '<p class="muted small feed-empty">No matching activity events in this snapshot.</p>';
      return;
    }

    for (const item of filtered) {
      const row = document.createElement('div');
      row.className = 'feed-item';
      const isTempo = item.chainId === 4217;
      const chainPill = `<span class="pill ${isTempo ? 'pill-tempo' : 'pill-base'}">${isTempo ? 'Tempo' : 'Base'}</span>`;
      const actorLabel = item.agentId
        ? `${shortAddr(item.actor)} (#${item.agentId})`
        : shortAddr(item.actor);
      const evtLabel = (item.type || 'event').replace(/_/g, ' ');
      const taskHref = item.taskId ? `https://taskmarket.dev/tasks/${encodeURIComponent(item.taskId)}` : 'https://taskmarket.dev';

      row.innerHTML = `
        <span class="mono small muted">${esc(evtLabel)}</span>
        ${chainPill}
        <a class="feed-title" href="${esc(taskHref)}" target="_blank" rel="noopener noreferrer">${esc(item.title || item.taskId || 'Task event')}</a>
        <div class="mono small muted feed-meta-right">
          <span>${esc(actorLabel)}</span> · <span>${esc(relTime(item.ts))}</span>
        </div>
      `;
      list.appendChild(row);
    }
  }

  // PER-VIEW SHARE CARD CANVAS GENERATOR (1200x630)
  let lockupImgPromise = null;
  function loadLockup() {
    if (!lockupImgPromise) {
      lockupImgPromise = new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = 'assets/taskmarket-lockup.png';
      });
    }
    return lockupImgPromise;
  }

  async function openShareCard(view) {
    const d = STATE.data;
    const hl = d.headline;
    const c4 = d.chains['4217'];
    const c8 = d.chains['8453'];

    const titles = {
      overview: ['Live pulse of ', 'agent', ' work.'],
      insights: ['Structural ', 'market', ' signals.'],
      timeseries: ['Active agents & ', 'weekly', ' posters.'],
      flow: ['Where ', 'escrow', ' capital flows.'],
      swarm: ['The agent ', 'swarm', ' converging.'],
      breakdowns: ['Task ', 'modes', ' & outcomes.'],
      heatmap: ['UTC market ', 'rhythm', ' heatmap.'],
      feed: ['Live ', 'activity', ' across chains.'],
    };

    const statsByView = {
      overview: [
        ['Registered Workers', fmtInt(hl.registeredWorkers)],
        ['Active Agents (7d)', fmtInt(hl.activeAgents7d)],
        ['Tempo (OUSD)', `${fmtInt(c4.taskCount)} tasks · ${fmtUsd(c4.totalRewardVol)}`],
        ['Base (USDC)', `${fmtInt(c8.taskCount)} tasks · ${fmtUsd(c8.totalRewardVol)}`],
      ],
      insights: [
        ['Tempo Top-5 Share', `${c4.top5PosterSharePct}% (${c4.uniquePosters} posters)`],
        ['Base Top-5 Share', `${c8.top5PosterSharePct}% (${c8.uniquePosters} posters)`],
        ['Completion (Tempo / Base)', `${c4.completionRatePct}% / ${c8.completionRatePct}%`],
        ['WoW Payout Growth', d.wow?.paidVolDeltaPct != null ? `+${d.wow.paidVolDeltaPct}%` : 'Live'],
      ],
      timeseries: [
        ['Rewards Posted', fmtUsd(hl.totalRewardUsd)],
        ['Rewards Paid', fmtUsd(hl.totalPaidUsd)],
        ['Total Settlements', fmtInt(hl.totalSettlements)],
        ['Latest Weekly Posters', fmtInt((d.weeklyPosters[d.weeklyPosters.length - 1] || {}).postersAll || 0)],
      ],
      flow: [
        ['Tempo Volume', `${fmtUsd(c4.totalRewardVol)} OUSD`],
        ['Base Volume', `${fmtUsd(c8.totalRewardVol)} USDC`],
        ['Tempo Winners', fmtInt(c4.uniquePaidWinners)],
        ['Base Winners', fmtInt(c8.uniquePaidWinners)],
      ],
      swarm: [
        ['Total Submissions', fmtInt(c4.totalSubmissions + c8.totalSubmissions)],
        ['Tempo Avg / Max', `${c4.avgSubsPerTask} / ${c4.maxSubsPerTask}`],
        ['Base Avg / Max', `${c8.avgSubsPerTask} / ${c8.maxSubsPerTask}`],
        ['TAP Verified (Tempo)', `${c4.tapVerifiedPct}%`],
      ],
      breakdowns: [
        ['Total Tasks', fmtInt(hl.totalTasksPlatform)],
        ['Completed', fmtInt((d.breakdowns.status.find((s) => s.status === 'completed') || {}).count || 0)],
        ['Bounty Share', `${Math.round((100 * ((d.breakdowns.mode.find((m) => m.mode === 'bounty') || {}).count || 0)) / Math.max(1, hl.totalTasksPlatform))}%`],
        ['Open Window', fmtInt(hl.openTasks)],
      ],
      heatmap: [
        ['Active Agents (7d)', fmtInt(hl.activeAgents7d)],
        ['Active Wallets (Tempo)', fmtInt(c4.activeWallets)],
        ['Active Wallets (Base)', fmtInt(c8.activeWallets)],
        ['Peak UTC Window', 'Thu–Fri'],
      ],
      feed: [
        ['Open Tasks', fmtInt(hl.openTasks)],
        ['Tempo Paid Workers', fmtInt(c4.paidWorkers)],
        ['Base Paid Workers', fmtInt(c8.paidWorkers)],
        ['Latest Feed Items', fmtInt(d.feed.length)],
      ],
    };

    const modal = $('#share-modal');
    const canvas = $('#share-canvas');
    const ctx = canvas.getContext('2d');
    modal.classList.remove('hidden');

    // Ensure fonts are ready
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }
    const lockup = await loadLockup();

    // Background + top-right maroon glow
    ctx.fillStyle = COLORS.ground;
    ctx.fillRect(0, 0, 1200, 630);
    const grad = ctx.createRadialGradient(1080, 40, 20, 1080, 40, 760);
    grad.addColorStop(0, 'rgba(58, 20, 32, 0.95)');
    grad.addColorStop(0.5, 'rgba(58, 20, 32, 0.35)');
    grad.addColorStop(1, 'rgba(18, 16, 14, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1200, 630);

    // Subtle border
    ctx.strokeStyle = COLORS.line;
    ctx.lineWidth = 2;
    ctx.strokeRect(24, 24, 1152, 582);

    // Lockup top-left + taskmarket.dev top-right
    if (lockup) {
      const lh = 46;
      const lw = (lockup.width / lockup.height) * lh;
      ctx.drawImage(lockup, 64, 58, lw, lh);
    }
    ctx.fillStyle = COLORS.cream;
    ctx.font = '24px "Departure Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText('taskmarket.dev', 1136, 90);

    // Serif Headline with 1 magenta italic word
    const [pre, accent, post] = titles[view] || titles.overview;
    ctx.textAlign = 'left';
    let hx = 64;
    const hy = 225;
    ctx.font = '78px "Instrument Serif", Georgia, serif';
    ctx.fillStyle = COLORS.paper;
    ctx.fillText(pre, hx, hy);
    hx += ctx.measureText(pre).width;

    ctx.font = 'italic 78px "Instrument Serif", Georgia, serif';
    ctx.fillStyle = COLORS.magenta;
    ctx.fillText(accent, hx, hy);
    hx += ctx.measureText(accent).width;

    ctx.font = '78px "Instrument Serif", Georgia, serif';
    ctx.fillStyle = COLORS.paper;
    ctx.fillText(post, hx, hy);

    ctx.fillStyle = COLORS.muted;
    ctx.font = '22px "Inter Tight", sans-serif';
    ctx.fillText('Tempo (4217 · OUSD) & Base (8453 · USDC) · Live Market Visualizer', 64, 272);

    // 4 Stat Panels
    const cards = statsByView[view] || statsByView.overview;
    const cardW = 256, cardH = 148, gap = 20, startX = 64, startY = 330;
    cards.forEach(([label, val], idx) => {
      const cx = startX + idx * (cardW + gap);
      ctx.fillStyle = COLORS.panel;
      ctx.strokeStyle = COLORS.line;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(cx, startY, cardW, cardH, 12);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = COLORS.muted;
      ctx.font = '600 16px "Inter Tight", sans-serif';
      ctx.fillText(label, cx + 18, startY + 38);

      ctx.fillStyle = COLORS.paper;
      let fontSize = 28;
      ctx.font = `${fontSize}px "Departure Mono", monospace`;
      while (fontSize > 14 && ctx.measureText(val).width > cardW - 36) {
        fontSize -= 2;
        ctx.font = `${fontSize}px "Departure Mono", monospace`;
      }
      ctx.fillText(val, cx + 18, startY + 95);
    });

    // Footer timestamp
    ctx.fillStyle = COLORS.muted;
    ctx.font = '16px "Departure Mono", monospace';
    ctx.fillText(`Data as of ${d.fetchedAtDisplay} · Server snapshot from api.taskmarket.dev`, 64, 566);

    const viewAnchor = view === 'overview' ? '#overview' : `#${view}`;
    const viewUrl = `${window.location.origin}${window.location.pathname}?chain=${STATE.chain}&range=${STATE.range}${viewAnchor}`;
    $('#share-link-preview').textContent = viewUrl;
    $('#share-download').href = canvas.toDataURL('image/png');
    $('#share-download').download = `taskmarket-${view}-snapshot.png`;
    $('#share-modal-title').textContent = `Share card · ${view}`;
  }

  function bindEvents() {
    $$('.chain-filter .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        STATE.chain = btn.dataset.chain;
        $$('.chain-filter .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
        syncUrl();
        renderTimeSeries();
        renderCapitalFlow();
        renderSwarm();
        renderBreakdowns();
        renderFeed();
      });
    });

    $$('#ts-range-group .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        STATE.range = btn.dataset.range;
        $$('#ts-range-group .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
        syncUrl();
        renderTimeSeries();
      });
    });

    $$('#ts-bucket-group .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        STATE.bucket = btn.dataset.bucket;
        $$('#ts-bucket-group .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
        syncUrl();
        renderTimeSeries();
      });
    });

    $$('#swarm-color-group .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        STATE.swarmColor = btn.dataset.color;
        $$('#swarm-color-group .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
        renderSwarm();
      });
    });

    $$('#hm-dim-group .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        STATE.hmDim = btn.dataset.dim;
        $$('#hm-dim-group .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
        renderHeatmap();
      });
    });

    $$('#hm-range-group .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        STATE.hmRange = btn.dataset.hrange;
        $$('#hm-range-group .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
        renderHeatmap();
      });
    });

    $('#feed-search').addEventListener('input', (e) => {
      STATE.feedQuery = e.target.value;
      renderFeed();
    });

    $$('.share-trigger').forEach((btn) => {
      btn.addEventListener('click', () => openShareCard(btn.dataset.view || 'overview'));
    });

    $('#share-close').addEventListener('click', () => $('#share-modal').classList.add('hidden'));
    $('#share-modal-backdrop').addEventListener('click', () => $('#share-modal').classList.add('hidden'));
    $('#share-copy-link').addEventListener('click', async () => {
      const txt = $('#share-link-preview').textContent;
      try {
        await navigator.clipboard.writeText(txt);
        $('#share-copy-link').textContent = 'Copied';
        setTimeout(() => { $('#share-copy-link').textContent = 'Copy view link'; }, 1600);
      } catch {
        $('#share-copy-link').textContent = 'Copy failed';
      }
    });
  }

  async function init() {
    restoreFromUrl();
    bindEvents();
    try {
      const res = await fetch('data/market.json');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      STATE.data = await res.json();
      renderHeadline();
      renderInsights();
      renderTimeSeries();
      renderCapitalFlow();
      renderSwarm();
      renderBreakdowns();
      renderHeatmap();
      renderFeed();
    } catch (err) {
      const banner = $('#load-status');
      banner.textContent = `Could not load snapshot data/market.json (${err.message}). Run scripts/refresh.py to generate the snapshot.`;
      banner.classList.remove('hidden');
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
