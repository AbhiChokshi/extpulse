(function () {
  const vscode = acquireVsCodeApi();
  const mode = document.body.dataset.mode || 'sidebar';

  const saved = (typeof vscode.getState === 'function' && vscode.getState()) || {};
  let ui = {
    tab: saved.tab || 'overview',
    scope: saved.scope || 'mine',
    range: saved.range || 30,
    search: '',
    sortBy: saved.sortBy || 'totalReach',
    sortDir: saved.sortDir || 'desc',
    focusId: '',
    expanded: {},
  };

  let state = {
    items: [],
    metrics: [],
    history: [],
    summary: {},
    deltas: { d7: { hasBaseline: false }, d30: { hasBaseline: false } },
    trend: [],
    alerts: [],
    lastUpdated: '',
    busy: false,
    hasToken: false,
    trackerPreview: null,
  };

  const ICONS = {
    pulse: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>',
    refresh: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/></svg>',
    plus: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    search: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>',
    expand: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>',
    ext: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14 21 3"/></svg>',
    copy: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    trash: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
    download: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    eye: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>',
  };

  function persistUi() {
    if (typeof vscode.setState === 'function') {
      vscode.setState({ tab: ui.tab, scope: ui.scope, range: ui.range, sortBy: ui.sortBy, sortDir: ui.sortDir });
    }
  }

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmt(n) {
    const v = Number(n) || 0;
    if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
    if (v >= 10_000) return `${(v / 1_000).toFixed(1)}K`;
    return v.toLocaleString();
  }

  function relTime(iso) {
    if (!iso) return 'Not yet fetched';
    const sec = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
    if (sec < 60) return `${sec}s ago`;
    const min = Math.round(sec / 60);
    if (min < 60) return `${min}m ago`;
    const hr = Math.round(min / 60);
    if (hr < 48) return `${hr}h ago`;
    return `${Math.round(hr / 24)}d ago`;
  }

  function deltaPill(delta, hasBaseline, label) {
    if (!hasBaseline) return `<span class="pill neutral" title="Waiting for next daily snapshot">${esc(label || 'Baseline')}</span>`;
    const n = Number(delta) || 0;
    if (n > 0) return `<span class="pill ok tabular">+${fmt(n)}</span>`;
    if (n < 0) return `<span class="pill bad tabular">${fmt(n)}</span>`;
    return `<span class="pill neutral tabular">0</span>`;
  }

  function sparklineSvg(values, color, label = '') {
    const pts = (values || []).map((v) => Number(v) || 0);
    if (pts.length === 0) {
      return `<svg width="78" height="24" viewBox="0 0 78 24" aria-hidden="true"><circle cx="39" cy="12" r="2.2" fill="${color}" fill-opacity="0.45"/></svg>`;
    }
    if (pts.length === 1) {
      const tip = `${label ? label + ': ' : ''}${fmt(pts[0])} (1 snapshot — refresh again or wait for next poll to plot trend)`;
      return `<svg width="78" height="24" viewBox="0 0 78 24" role="img" aria-label="${esc(tip)}">
        <line x1="4" y1="12" x2="74" y2="12" stroke="${color}" stroke-opacity="0.22" stroke-width="1"/>
        <circle cx="39" cy="12" r="3.4" fill="${color}" stroke="#0f172a" stroke-width="1.2"><title>${esc(tip)}</title></circle>
      </svg>`;
    }
    const min = Math.min(...pts);
    const max = Math.max(...pts);
    const span = max - min;
    const coords = pts.map((v, i) => {
      const x = 5 + (i / (pts.length - 1)) * 68;
      const y = span === 0 ? 12 : 20 - ((v - min) / span) * 16;
      return { x, y, v, prev: i > 0 ? pts[i - 1] : v };
    });
    const path = coords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const dots = coords.map((p, i) => {
      const dotColor = i === 0 ? color : (p.v > p.prev ? '#22c55e' : (p.v < p.prev ? '#ef4444' : color));
      const r = i === coords.length - 1 ? 3 : 2.1;
      const delta = i === 0 ? '' : (p.v >= p.prev ? ` (+${fmt(p.v - p.prev)})` : ` (${fmt(p.v - p.prev)})`);
      return `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${r}" fill="${dotColor}" stroke="#0f172a" stroke-width="0.9"><title>${esc(label ? label + ' ' : '')}#${i + 1}: ${fmt(p.v)}${delta}</title></circle>`;
    }).join('');
    return `<svg width="78" height="24" viewBox="0 0 78 24" role="img" aria-label="${esc(label || 'Trend')} sparkline">
      <polyline points="${path}" fill="none" stroke="${color}" stroke-width="1.5" stroke-opacity="0.85" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="${span === 0 ? '2 2' : 'none'}"/>
      ${dots}
    </svg>`;
  }

  function formatTrendAxisLabel(point, showDate) {
    if (!point) return '';
    const day = String(point.day || '');
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) return day.slice(5);
    const tsMs = point.ts ? Date.parse(point.ts) : NaN;
    if (Number.isFinite(tsMs)) {
      const dt = new Date(tsMs);
      const hh = String(dt.getHours()).padStart(2, '0');
      const mm = String(dt.getMinutes()).padStart(2, '0');
      if (showDate) {
        const mo = String(dt.getMonth() + 1).padStart(2, '0');
        const da = String(dt.getDate()).padStart(2, '0');
        return `${mo}-${da} ${hh}:${mm}`;
      }
      return `${hh}:${mm}`;
    }
    return day;
  }

  function formatTrendTooltipTime(point) {
    if (!point) return '';
    const day = String(point.day || '');
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
    const tsMs = point.ts ? Date.parse(point.ts) : NaN;
    if (Number.isFinite(tsMs)) {
      const dt = new Date(tsMs);
      const mo = String(dt.getMonth() + 1).padStart(2, '0');
      const da = String(dt.getDate()).padStart(2, '0');
      const hh = String(dt.getHours()).padStart(2, '0');
      const mm = String(dt.getMinutes()).padStart(2, '0');
      return `${mo}-${da} ${hh}:${mm}`;
    }
    return day;
  }

  function trendChartSvg(series) {
    const w = 680, h = 222, padL = 48, padR = 64, padT = 18, padB = 36;
    if (!series || series.length === 0) {
      return `<div class="empty p-compact"><h3>No snapshots yet</h3><span>Click Refresh to capture your first baseline.</span></div>`;
    }
    const maxVal = Math.max(10, ...series.flatMap((s) => [s.reach, s.ms, s.ov, s.ghRel]));
    const xAt = (i) => series.length === 1 ? (padL + (w - padL - padR) / 2) : padL + (i / (series.length - 1)) * (w - padL - padR);
    const yAt = (v) => padT + (1 - (Number(v) || 0) / maxVal) * (h - padT - padB);
    const axisY = h - padB;

    const uniqueDates = new Set(series.map((s) => {
      if (!s || /^\d{4}-\d{2}-\d{2}$/.test(String(s.day || ''))) return '';
      const ms = s.ts ? Date.parse(s.ts) : NaN;
      if (!Number.isFinite(ms)) return '';
      const d = new Date(ms);
      return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    }).filter(Boolean));
    const showDate = uniqueDates.size > 1;

    const gridLines = [0, 0.25, 0.5, 0.75, 1].map((t) => {
      const y = padT + (1 - t) * (h - padT - padB);
      const val = Math.round(maxVal * t);
      return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="rgba(148,163,184,0.14)" stroke-width="1"/>
        <text x="${padL - 8}" y="${(y + 3).toFixed(1)}" text-anchor="end" fill="#94a3b8" font-size="10">${fmt(val)}</text>`;
    }).join('');

    const seriesMeta = [
      { key: 'reach', label: 'Reach', color: '#22c55e' },
      { key: 'ov', label: 'Open VSX', color: '#a78bfa' },
      { key: 'ms', label: 'VS Code', color: '#38bdf8' },
      { key: 'ghRel', label: 'GH Rel', color: '#f59e0b' },
    ];

    const mkLine = ({ key, label, color }) => {
      if (series.length === 1) {
        const cx = xAt(0), cy = yAt(series[0][key]);
        const val = series[0][key];
        return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.5" fill="${color}" stroke="#0f172a" stroke-width="1.2"><title>${esc(formatTrendTooltipTime(series[0]))} · ${label}: ${fmt(val)}</title></circle>
          <text x="${(cx + 10).toFixed(1)}" y="${(cy + 3.5).toFixed(1)}" fill="${color}" font-size="10" font-weight="600">${esc(label)}: ${fmt(val)}</text>`;
      }
      const d = series.map((s, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(s[key]).toFixed(1)}`).join(' ');
      const dots = series.length <= 24
        ? series.map((s, i) => `<circle cx="${xAt(i).toFixed(1)}" cy="${yAt(s[key]).toFixed(1)}" r="3.4" fill="${color}" stroke="#0f172a" stroke-width="1"><title>${esc(formatTrendTooltipTime(s))} · ${label}: ${fmt(s[key])}</title></circle>`).join('')
        : '';
      const last = series[series.length - 1];
      const ly = yAt(last[key]);
      return `<path d="${d}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>${dots}
        <text x="${(w - padR + 6).toFixed(1)}" y="${(ly + 3).toFixed(1)}" fill="${color}" font-size="9.5" font-weight="600">${fmt(last[key])}</text>`;
    };

    const maxTicks = showDate ? 4 : 5;
    const labelIdxs = series.length <= maxTicks
      ? series.map((_, i) => i)
      : Array.from({ length: maxTicks }, (_, k) => Math.round((k * (series.length - 1)) / (maxTicks - 1)));
    const xLabels = [...new Set(labelIdxs)].map((i) => {
      const x = xAt(i).toFixed(1);
      const lbl = formatTrendAxisLabel(series[i], showDate);
      return `<line x1="${x}" y1="${axisY.toFixed(1)}" x2="${x}" y2="${(axisY + 4).toFixed(1)}" stroke="rgba(148,163,184,0.35)" stroke-width="1"/>
        <text x="${x}" y="${h - 12}" text-anchor="middle" fill="#94a3b8" font-size="10">${esc(lbl)}</text>`;
    }).join('');

    return `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Combined reach trend chart">
      ${gridLines}
      ${seriesMeta.map(mkLine).join('')}
      ${xLabels}
    </svg>`;
  }

  function svgShareBar(msPct, ovPct, ghPct) {
    const m = Math.max(0, Math.min(100, msPct));
    const o = Math.max(0, Math.min(100 - m, ovPct));
    const g = Math.max(0, 100 - m - o);
    return `<svg class="svg-bar-sm" viewBox="0 0 100 6" preserveAspectRatio="none" role="img" aria-label="Platform share bar">
      <rect x="0" y="0" width="100" height="6" fill="rgba(148,163,184,0.16)"/>
      ${m > 0 ? `<rect x="0" y="0" width="${m}" height="6" fill="#38bdf8"/>` : ''}
      ${o > 0 ? `<rect x="${m}" y="0" width="${o}" height="6" fill="#a78bfa"/>` : ''}
      ${g > 0 ? `<rect x="${m + o}" y="0" width="${g}" height="6" fill="#22c55e"/>` : ''}
    </svg>`;
  }

  function svgProgressBar(pct) {
    const p = Math.max(0, Math.min(100, Number(pct) || 0));
    return `<svg class="svg-bar" viewBox="0 0 100 7" preserveAspectRatio="none" role="img" aria-label="Milestone progress ${p}%">
      <defs><linearGradient id="epGrad" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#38bdf8"/><stop offset="100%" stop-color="#22c55e"/></linearGradient></defs>
      <rect x="0" y="0" width="100" height="7" fill="rgba(148,163,184,0.16)"/>
      ${p > 0 ? `<rect x="0" y="0" width="${p}" height="7" fill="url(#epGrad)"/>` : ''}
    </svg>`;
  }

  function donutSvg(summary) {
    const segs = [
      { label: 'VS Code', value: summary.msReach || 0, color: '#38bdf8', cls: 'c-ms' },
      { label: 'Open VSX', value: summary.ovDownloads || 0, color: '#a78bfa', cls: 'c-ov' },
      { label: 'GH Releases', value: summary.ghReleaseDl || 0, color: '#22c55e', cls: 'c-reach' },
      { label: 'npm / PyPI', value: summary.pkgMonthDl || 0, color: '#f59e0b', cls: 'c-gh' },
    ];
    const total = segs.reduce((s, x) => s + x.value, 0);
    const r = 46, cx = 60, cy = 60, circ = 2 * Math.PI * r;
    let offset = 0;
    const arcs = total > 0
      ? segs.filter((s) => s.value > 0).map((s) => {
          const len = (s.value / total) * circ;
          const out = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${s.color}" stroke-width="14" stroke-dasharray="${len.toFixed(2)} ${circ.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})"><title>${esc(s.label)}: ${fmt(s.value)} (${Math.round((s.value / total) * 100)}%)</title></circle>`;
          offset += len;
          return out;
        }).join('')
      : `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="rgba(148,163,184,0.2)" stroke-width="14"/>`;

    const legend = segs.map((s) => {
      const pct = total > 0 ? Math.round((s.value / total) * 100) : 0;
      return `<div class="donut-row">
        <span class="leg-item"><span class="swatch ${s.cls}"></span> ${esc(s.label)}</span>
        <span class="tabular"><b>${fmt(s.value)}</b> <span class="muted">${pct}%</span></span>
      </div>`;
    }).join('');

    return `<div class="donut-wrap">
      <svg width="120" height="120" viewBox="0 0 120 120" role="img" aria-label="Platform share donut chart">
        ${arcs}
        <text x="${cx}" y="${cy - 2}" text-anchor="middle" fill="#f8fafc" font-size="14" font-weight="700">${fmt(total)}</text>
        <text x="${cx}" y="${cy + 12}" text-anchor="middle" fill="#94a3b8" font-size="9">REACH</text>
      </svg>
      <div class="donut-legend">${legend}</div>
    </div>`;
  }

  function filteredItems() {
    const q = ui.search.trim().toLowerCase();
    return (state.metrics || []).filter((m) => {
      if (ui.scope === 'mine' && m.watchlist) return false;
      if (ui.scope === 'watchlist' && !m.watchlist) return false;
      if (q) {
        const hay = `${m.label} ${m.id} ${m.repoSlug} ${m.extensionId} ${m.packageName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function sortRows(rows) {
    const dir = ui.sortDir === 'asc' ? 1 : -1;
    const keyVal = (r) => {
      if (ui.sortBy === 'label') return r.label.toLowerCase();
      if (ui.sortBy === 'health') return r.health.score;
      return r.summary[ui.sortBy] ?? 0;
    };
    return [...rows].sort((a, b) => {
      const av = keyVal(a), bv = keyVal(b);
      if (typeof av === 'string') return av.localeCompare(bv) * dir;
      return (av - bv) * dir;
    });
  }

  function itemSpark(itemId, key) {
    const src = ((state.history || []).length >= 2) ? state.history : (state.intraday || state.history || []);
    return src.slice(-20).map((h) => {
      const v = h.items && h.items[itemId];
      return v ? Number(v[key]) || 0 : 0;
    });
  }

  function renderHeader() {
    const stale = state.lastUpdated && (Date.now() - Date.parse(state.lastUpdated)) > 60 * 60 * 1000;
    const dotCls = state.busy ? 'dot busy' : (stale ? 'dot stale' : 'dot');
    const statusText = state.busy ? 'Refreshing live APIs…' : `Updated ${relTime(state.lastUpdated)}`;
    const scopeBtns = ['mine', 'watchlist', 'all'].map((s) =>
      `<button type="button" data-scope="${s}" class="${ui.scope === s ? 'active' : ''}">${s === 'mine' ? 'Mine' : (s === 'watchlist' ? 'Watchlist' : 'All')}</button>`
    ).join('');
    const rangeBtns = mode === 'full' ? [[1, '24h'], [7, '7d'], [30, '30d'], [90, '90d'], [0, 'All']].map(([d, lbl]) =>
      `<button type="button" data-range="${d}" class="${ui.range === d ? 'active' : ''}">${lbl}</button>`
    ).join('') : '';

    return `<div class="topbar">
      <div class="brand">
        <div class="brand-mark">${ICONS.pulse}</div>
        <div>
          <h1>ExtPulse</h1>
          <div class="status-line"><span class="${dotCls}"></span><span>${esc(statusText)}</span>${state.hasToken ? ' · <span class="pill ok">GH Token</span>' : ''}</div>
        </div>
      </div>
      <div class="toolbar">
        <div class="seg" role="group" aria-label="Scope filter">${scopeBtns}</div>
        ${rangeBtns ? `<div class="seg" role="group" aria-label="Time range">${rangeBtns}</div>` : ''}
        <button type="button" data-action="refresh" title="Refresh Stats Now" aria-label="Refresh Stats Now">${ICONS.refresh}${mode === 'full' ? ' Refresh' : ''}</button>
        <button type="button" class="primary" data-action="add" title="Add Extension, Repo, npm, or PyPI" aria-label="Add item">${ICONS.plus}${mode === 'full' ? ' Add' : ''}</button>
        ${mode === 'full'
          ? `<button type="button" data-action="discover" title="Auto-discover all extensions for a publisher">${ICONS.search} Discover</button>`
          : `<button type="button" data-action="openFull" title="Open Full Dashboard" aria-label="Open Full Dashboard">${ICONS.expand}</button>`}
      </div>
    </div>`;
  }

  function renderKpis() {
    const sum = state.summary || {};
    const d = (ui.range === 7 ? state.deltas?.d7 : state.deltas?.d30) || { hasBaseline: false };
    const reachSeries = (state.trend || []).map((t) => t.reach);
    const msSeries = (state.trend || []).map((t) => t.ms);
    const ovSeries = (state.trend || []).map((t) => t.ov);
    const starSeries = (state.trend || []).map((t) => t.stars);

    const cards = [
      {
        label: 'Combined Reach',
        val: fmt(sum.totalReach || 0),
        sub: `${sum.count || 0} tracked`,
        pill: deltaPill(d.reach, d.hasBaseline, 'Baseline'),
        spark: sparklineSvg(reachSeries, '#22c55e', 'Reach'),
      },
      {
        label: 'Open VSX',
        val: fmt(sum.ovDownloads || 0),
        sub: `downloads · ${sum.shares?.ovsx || 0}%`,
        pill: deltaPill(d.ovDownloads, d.hasBaseline, 'OVSX'),
        spark: sparklineSvg(ovSeries, '#a78bfa', 'Open VSX'),
      },
      {
        label: 'VS Code Mkt',
        val: fmt(sum.msReach || 0),
        sub: `${fmt(sum.msInstalls || 0)} installs`,
        pill: deltaPill(d.msReach, d.hasBaseline, 'MS'),
        spark: sparklineSvg(msSeries, '#38bdf8', 'VS Code'),
      },
      {
        label: 'GitHub Stars',
        val: fmt(sum.ghStars || 0),
        sub: `${fmt(sum.ghReleaseDl || 0)} rel DL`,
        pill: deltaPill(d.ghStars, d.hasBaseline, `${fmt(sum.ghForks || 0)} forks`),
        spark: sparklineSvg(starSeries, '#f59e0b', 'Stars'),
      },
    ];
    if (mode === 'full') {
      const driftCls = (sum.driftCount || 0) === 0 ? 'ok' : 'warn';
      cards.push({
        label: 'Health & Sync',
        val: `${sum.avgHealth || 0}/100`,
        sub: sum.ratingTotal ? `★ ${sum.avgRating} (${sum.ratingTotal})` : 'No ratings yet',
        pill: `<span class="pill ${driftCls}">${sum.driftCount || 0} drift</span>`,
        spark: '',
      });
    }
    return `<div class="kpi-grid">${cards.map((c) => `
      <div class="kpi">
        <div class="kpi-head"><span>${esc(c.label)}</span>${c.pill}</div>
        <div class="kpi-val">${esc(c.val)}</div>
        <div class="kpi-foot"><span>${esc(c.sub)}</span>${c.spark}</div>
      </div>`).join('')}</div>`;
  }

  function renderDriftBadge(drift) {
    if (drift.status === 'synced') return '<span class="pill ok">IN SYNC</span>';
    if (drift.status === 'missing') return '<span class="pill bad">UNPUBLISHED</span>';
    return `<span class="pill warn" title="${esc(drift.issues.join(' • '))}">DRIFT</span>`;
  }

  function renderSidebarCards(rows) {
    if (!rows.length) {
      return `<div class="empty">
        <h3>Nothing tracked here</h3>
        <span>Auto-discover your publisher ID or add an extension, repo, npm, or PyPI package.</span>
        <div class="toolbar">
          <button type="button" class="primary" data-action="discover">${ICONS.search} Discover Publisher</button>
          <button type="button" data-action="detect">${ICONS.plus} Track Workspace</button>
        </div>
      </div>`;
    }
    return `<div class="cards">${rows.map((m) => {
      const s = m.summary;
      const tot = Math.max(1, s.totalReach);
      const msPct = Math.round((s.msReach / tot) * 100);
      const ovPct = Math.round((s.ovDownloads / tot) * 100);
      const ghPct = Math.max(0, 100 - msPct - ovPct);
      return `<div class="item-card">
        <div class="item-top">
          <div class="item-title">
            <div class="item-name">${esc(m.label)} ${m.watchlist ? '<span class="pill info">WATCH</span>' : ''}</div>
            <div class="item-sub">${esc(m.id)}</div>
          </div>
          ${renderDriftBadge(m.drift)}
        </div>
        <div class="metrics-strip">
          <div class="m-cell"><div class="m-label">Reach</div><div class="m-val">${fmt(s.totalReach)}</div></div>
          <div class="m-cell"><div class="m-label">Open VSX</div><div class="m-val">${fmt(s.ovDownloads)}</div><div class="m-sub">${s.ovVersion ? `v${esc(s.ovVersion)}` : '—'}</div></div>
          <div class="m-cell"><div class="m-label">VS Code</div><div class="m-val">${fmt(s.msReach)}</div><div class="m-sub">${s.msVersion ? `v${esc(s.msVersion)}` : '—'}</div></div>
          <div class="m-cell"><div class="m-label">Stars</div><div class="m-val">${fmt(s.ghStars)}</div><div class="m-sub">${fmt(s.ghReleaseDl)} rel DL</div></div>
        </div>
        ${svgShareBar(msPct, ovPct, ghPct)}
        ${m.drift.issues.length ? `<div class="muted fs-sm">${esc(m.drift.issues[0])}</div>` : ''}
        <div class="item-actions">
          <button type="button" data-open-detail="${esc(m.id)}" data-detail-tab="${m.kind === 'extension' ? 'extensions' : 'packages'}">${ICONS.expand} Details</button>
          ${m.repoSlug ? `<button type="button" data-open="https://github.com/${esc(m.repoSlug)}">${ICONS.ext} GitHub</button>` : ''}
          <button type="button" data-toggle-watch="${esc(m.id)}" title="Toggle Watchlist">${ICONS.eye}</button>
          <button type="button" class="danger" data-remove="${esc(m.id)}" title="Remove">${ICONS.trash}</button>
        </div>
      </div>`;
    }).join('')}</div>`;
  }

  function renderComparisonTable(rows) {
    const sorted = sortRows(rows);
    const arrow = (col) => ui.sortBy === col ? (ui.sortDir === 'asc' ? ' ▲' : ' ▼') : '';
    return `<div class="panel">
      <div class="panel-head">
        <h2>Portfolio Comparison</h2>
        <div class="toolbar">
          <input type="search" id="searchInput" value="${esc(ui.search)}" placeholder="Filter tracked items…" aria-label="Filter tracked items" />
          <button type="button" data-action="copyBadges">${ICONS.copy} Badges</button>
        </div>
      </div>
      <div class="table-scroll">
        <table>
          <thead><tr>
            <th class="sortable" data-sort="label">Project${arrow('label')}</th>
            <th>Kind</th>
            <th class="num sortable" data-sort="totalReach">Reach${arrow('totalReach')}</th>
            <th class="num sortable" data-sort="msReach">VS Code${arrow('msReach')}</th>
            <th class="num sortable" data-sort="ovDownloads">Open VSX${arrow('ovDownloads')}</th>
            <th class="num sortable" data-sort="ghStars">Stars${arrow('ghStars')}</th>
            <th class="num sortable" data-sort="ghReleaseDl">Release DL${arrow('ghReleaseDl')}</th>
            <th class="num sortable" data-sort="pkgMonthDl">Pkg / mo${arrow('pkgMonthDl')}</th>
            <th class="num sortable" data-sort="health">Health${arrow('health')}</th>
            <th>Sync</th>
          </tr></thead>
          <tbody>
            ${sorted.map((m) => `<tr>
              <td><b>${esc(m.label)}</b> ${m.watchlist ? '<span class="pill info">WATCH</span>' : ''}<div class="item-sub">${esc(m.id)}</div></td>
              <td><span class="pill neutral">${esc(m.kind)}</span></td>
              <td class="num"><b>${fmt(m.summary.totalReach)}</b></td>
              <td class="num">${fmt(m.summary.msReach)} <span class="muted">${m.summary.msVersion ? `v${esc(m.summary.msVersion)}` : ''}</span></td>
              <td class="num">${fmt(m.summary.ovDownloads)} <span class="muted">${m.summary.ovVersion ? `v${esc(m.summary.ovVersion)}` : ''}</span></td>
              <td class="num">${fmt(m.summary.ghStars)}</td>
              <td class="num">${fmt(m.summary.ghReleaseDl)}</td>
              <td class="num">${fmt(m.summary.pkgMonthDl)}</td>
              <td class="num"><span class="pill ${m.health.score >= 80 ? 'ok' : (m.health.score >= 55 ? 'warn' : 'bad')}" title="${esc(m.health.checks.filter((c) => !c.pass).map((c) => 'Missing: ' + c.label).join(' • ') || 'All checks passing')}">${m.health.score} (${m.health.grade})</span></td>
              <td>${renderDriftBadge(m.drift)}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>`;
  }

  function renderDetailedCards(rows) {
    if (!rows.length) {
      return `<div class="empty"><h3>No matching items</h3><span>Click Add or Auto-Discover Publisher to populate ExtPulse.</span></div>`;
    }
    return `<div class="cards">${rows.map((m) => {
      const s = m.summary;
      const ms = m.marketplace;
      const ov = m.openVsx;
      const gh = m.github;
      const npm = m.npm;
      const pypi = m.pypi;
      const checksHtml = m.health.checks.map((c) => `<span class="pill ${c.pass ? 'ok' : 'bad'}">${c.pass ? '✓' : '×'} ${esc(c.label)}</span>`).join('');
      const relRows = (gh && gh.ok && gh.releases.length)
        ? gh.releases.slice(0, 5).map((r) => `<div class="rel-row"><span class="mono">${esc(r.tag)}</span><span class="tabular"><b>${fmt(r.totalDownloads)}</b> DL</span></div>`).join('')
        : '<div class="muted">No GitHub Releases found.</div>';
      const reviewsHtml = (ov && ov.ok && ov.reviews.length)
        ? ov.reviews.slice(0, 3).map((r) => `<div class="m-review"><b>${esc(r.user)}</b> · <span class="c-warn">${'★'.repeat(Math.max(1, Math.min(5, r.rating)))}</span><div class="muted">${esc(r.comment || r.title)}</div></div>`).join('')
        : '<div class="muted">No Open VSX reviews yet.</div>';
      const msErrors = (ms && !ms.ok) ? `<div class="err-text">VS Code: ${esc(ms.error)}</div>` : '';
      const ovErrors = (ov && !ov.ok) ? `<div class="err-text">Open VSX: ${esc(ov.error)}</div>` : '';
      const ghErrors = (gh && !gh.ok) ? `<div class="err-text">GitHub: ${esc(gh.error)}</div>` : '';
      const isFocused = ui.focusId === m.id;
      const missingChecks = m.health.checks.filter((c) => !c.pass).map((c) => 'Missing: ' + c.label).join(' • ') || 'All checks passing';

      return `<div class="item-card${isFocused ? ' focused' : ''}" id="card-${esc(m.id.replace(/[^a-zA-Z0-9_-]/g, '-'))}">
        <div class="item-top">
          <div class="item-title">
            <div class="item-name">${esc(m.label)} ${renderDriftBadge(m.drift)} <span class="pill ${m.health.score >= 80 ? 'ok' : 'warn'}" title="${esc(missingChecks)}">Health ${m.health.score} (${m.health.grade})</span> ${m.watchlist ? '<span class="pill info">WATCHLIST</span>' : ''}</div>
            <div class="item-sub">${esc(m.id)}${m.repoSlug ? ` · ${esc(m.repoSlug)}` : ''}</div>
          </div>
          <div class="item-actions">
            ${ms && ms.ok ? `<button type="button" data-open="${esc(ms.url)}">${ICONS.ext} VS Code</button>` : ''}
            ${ov && ov.ok ? `<button type="button" data-open="${esc(ov.url)}">${ICONS.ext} Open VSX</button>` : ''}
            ${gh && gh.ok ? `<button type="button" data-open="${esc(gh.url)}">${ICONS.ext} GitHub</button>` : ''}
            ${npm && npm.ok ? `<button type="button" data-open="${esc(npm.url)}">${ICONS.ext} npm</button>` : ''}
            ${pypi && pypi.ok ? `<button type="button" data-open="${esc(pypi.url)}">${ICONS.ext} PyPI</button>` : ''}
            <button type="button" data-toggle-watch="${esc(m.id)}">${ICONS.eye} ${m.watchlist ? 'Move to Mine' : 'Watch'}</button>
            <button type="button" class="danger" data-remove="${esc(m.id)}" title="Remove">${ICONS.trash}</button>
          </div>
        </div>
        ${msErrors}${ovErrors}${ghErrors}
        <div class="metrics-strip">
          <div class="m-cell"><div class="m-label">Combined Reach</div><div class="m-val">${fmt(s.totalReach)}</div><div class="m-sub">${sparklineSvg(itemSpark(m.id, 'reach'), '#22c55e', 'Reach')}</div></div>
          <div class="m-cell"><div class="m-label">VS Code Mkt</div><div class="m-val">${fmt(s.msReach)}</div><div class="m-sub">${s.msVersion ? `v${esc(s.msVersion)}` : '—'} · ${fmt(s.msInstalls)} inst · ${fmt(s.msUpdates || 0)} upd</div></div>
          <div class="m-cell"><div class="m-label">Open VSX</div><div class="m-val">${fmt(s.ovDownloads)}</div><div class="m-sub">${s.ovVersion ? `v${esc(s.ovVersion)}` : '—'} · ${ov && ov.ok && ov.verified ? 'Verified' : 'Unverified'} · downloads</div></div>
          <div class="m-cell"><div class="m-label">GitHub Repo</div><div class="m-val">${fmt(s.ghStars)} ★</div><div class="m-sub">${fmt(s.ghForks)} forks · ${fmt(s.ghOpenIssues)} issues</div></div>
          <div class="m-cell"><div class="m-label">Release DL</div><div class="m-val">${fmt(s.ghReleaseDl)}</div><div class="m-sub">${s.ghVsixDl ? `${fmt(s.ghVsixDl)} .vsix` : (s.ghVersion ? `tag v${esc(s.ghVersion)}` : 'No releases')}</div></div>
          ${(npm && npm.ok) || (pypi && pypi.ok) ? `<div class="m-cell"><div class="m-label">Pkg Downloads</div><div class="m-val">${fmt(s.pkgMonthDl)}</div><div class="m-sub">v${esc(s.pkgVersion)} · /mo</div></div>` : ''}
        </div>
        <div>
          <div class="kpi-head m-top-xs"><span>Next Milestone (${fmt(m.milestone.target)})</span><span class="tabular">${m.milestone.pct}%${m.milestone.etaDays ? ` · ETA ${m.milestone.etaDays}d` : ''}</span></div>
          ${svgProgressBar(m.milestone.pct)}
        </div>
        <div class="checks">${checksHtml}</div>
        ${gh && gh.ok && gh.traffic ? `<div class="muted fs-md">14-day GitHub Traffic: <b>${fmt(gh.traffic.views)}</b> views (${fmt(gh.traffic.uniqueViews)} unique) · <b>${fmt(gh.traffic.clones)}</b> clones (${fmt(gh.traffic.uniqueClones)} unique)</div>` : ''}
        ${gh && gh.ok && gh.latestCi ? `<div class="muted fs-md">Latest CI (${esc(gh.latestCi.name)}): <span class="pill ${gh.latestCi.conclusion === 'success' ? 'ok' : (gh.latestCi.conclusion === 'failure' ? 'bad' : 'info')}">${esc(gh.latestCi.conclusion || gh.latestCi.status)}</span></div>` : ''}
        <div class="sub-grid">
          <div class="sub-box"><h4>GitHub Release Assets</h4>${relRows}</div>
          <div class="sub-box"><h4>Recent Open VSX Reviews</h4>${reviewsHtml}</div>
        </div>
      </div>`;
    }).join('')}</div>`;
  }

  function renderTrackerTab() {
    const files = state.trackerPreview || {};
    const names = Object.keys(files);
    return `<div class="panel">
      <div class="panel-head">
        <h2>Daily GitHub Actions Stats Tracker</h2>
        <button type="button" class="primary" data-action="generateTracker">${ICONS.download} Write Files to Workspace</button>
      </div>
      <div class="muted">There's no single off-the-shelf repo combining VS Code Marketplace + Open VSX + GitHub Releases + npm + PyPI. Click <b>Write Files to Workspace</b> to scaffold a zero-dependency daily cron workflow that commits <span class="mono">stats/history.json</span> and <span class="mono">stats/LATEST.md</span> automatically every day.</div>
      ${names.map((n) => `<div><div class="kpi-head m-top-sm"><span class="mono">${esc(n)}</span></div><pre class="code">${esc(files[n])}</pre></div>`).join('')}
    </div>`;
  }

  function renderHistoryTab() {
    const rows = [...(state.history || [])].reverse().slice(0, 40);
    return `<div class="panel">
      <div class="panel-head">
        <h2>Exports &amp; Backups</h2>
        <div class="toolbar">
          <button type="button" class="primary" data-action="copyBadges">${ICONS.copy} Copy README Badges</button>
          <button type="button" data-action="exportJson">${ICONS.download} Export JSON</button>
          <button type="button" data-action="exportCsv">${ICONS.download} Export CSV</button>
          <button type="button" data-action="exportHtml">${ICONS.download} Export HTML Report</button>
          <button type="button" data-action="importHistory">Import JSON</button>
        </div>
      </div>
      <div class="muted">Snapshots are stored locally in VS Code <span class="mono">globalState</span> (zero external servers, zero telemetry). ${!state.hasToken ? 'Add an optional read-only GitHub token in OS Keychain for 5,000/hr limits &amp; 14-day views/clones. <button type="button" data-action="tokenGuide">Token Setup Steps</button> <button type="button" class="primary" data-action="setToken">Set Token</button>' : 'GitHub token is safely stored in OS Keychain.'}</div>
      <div class="table-scroll">
        <table>
          <thead><tr><th>Date (UTC)</th><th class="num">Items</th><th class="num">Combined Reach</th><th class="num">VS Code</th><th class="num">Open VSX</th><th class="num">Stars</th><th class="num">Release DL</th></tr></thead>
          <tbody>
            ${rows.length ? rows.map((h) => {
              const vals = Object.values(h.items || {});
              const sum = (fn) => vals.reduce((s, v) => s + (Number(fn(v)) || 0), 0);
              return `<tr>
                <td class="mono">${esc(h.day)}</td>
                <td class="num">${vals.length}</td>
                <td class="num"><b>${fmt(sum((v) => v.reach))}</b></td>
                <td class="num">${fmt(sum((v) => Math.max(v.msInstalls || 0, v.msDownloads || 0)))}</td>
                <td class="num">${fmt(sum((v) => v.ovDownloads))}</td>
                <td class="num">${fmt(sum((v) => v.ghStars))}</td>
                <td class="num">${fmt(sum((v) => v.ghReleaseDl))}</td>
              </tr>`;
            }).join('') : '<tr><td colspan="7" class="muted">No history yet.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>`;
  }

  function render() {
    const root = document.getElementById('app');
    if (!root) return;
    const activeSearchFocused = document.activeElement && document.activeElement.id === 'searchInput';
    const selStart = activeSearchFocused ? document.activeElement.selectionStart : 0;

    const rows = filteredItems();
    const rateLimitedCount = rows.filter((m) => m.github && !m.github.ok && /rate limit|403/i.test(m.github.error || '')).length;
    const rateBanner = rateLimitedCount > 0
      ? `<div class="banner"><span>GitHub API rate limited on ${rateLimitedCount} repo(s) (60/hr anonymous limit). Add a read-only GitHub token to restore Release DL, CI checks &amp; 14-day views/clones.</span><div class="toolbar"><button type="button" data-action="tokenGuide">Steps</button><button type="button" class="primary" data-action="setToken">Set Token</button></div></div>`
      : '';
    const banner = (state.alerts || []).length
      ? `<div class="banner info"><span>${esc(state.alerts[0].message)}</span><button type="button" data-action="dismissAlerts">Dismiss</button></div>`
      : '';

    if (mode !== 'full') {
      root.innerHTML = `${renderHeader()}${rateBanner}${banner}${renderKpis()}${renderSidebarCards(rows)}`;
      bindEvents();
      return;
    }

    const tabsHtml = [
      ['overview', 'Overview'],
      ['extensions', `Extensions (${rows.filter((r) => r.kind === 'extension').length})`],
      ['packages', `Packages & Repos (${rows.filter((r) => r.kind !== 'extension').length})`],
      ['tracker', 'GitHub Actions Tracker'],
      ['history', `History & Export (${(state.history || []).length})`],
    ].map(([id, label]) => `<button type="button" class="tab ${ui.tab === id ? 'active' : ''}" data-tab="${id}">${esc(label)}</button>`).join('');

    let bodyHtml = '';
    if (ui.tab === 'overview') {
      bodyHtml = `<div class="grid-2">
        <div class="panel">
          <div class="panel-head">
            <h2>Combined Reach &amp; Store Trend ${state.trendMode === 'intraday' ? '<span class="pill info">Live Intraday</span>' : ''}</h2>
            <div class="legend">
              <span class="leg-item"><span class="swatch-dot c-reach"></span>Total Reach</span>
              <span class="leg-item"><span class="swatch-dot c-ov"></span>Open VSX</span>
              <span class="leg-item"><span class="swatch-dot c-ms"></span>VS Code</span>
              <span class="leg-item"><span class="swatch-dot c-gh"></span>GH Releases</span>
            </div>
          </div>
          <div class="chart-wrap">${trendChartSvg(state.trend)}</div>
        </div>
        <div class="panel">
          <div class="panel-head"><h2>Platform Share</h2><span class="pill neutral">${ui.scope}</span></div>
          ${donutSvg(state.summary || {})}
          <div class="muted fs-md">Total ratings: <b>${state.summary?.ratingTotal || 0}</b>${state.summary?.avgRating ? ` · Avg <b>${state.summary.avgRating}</b> ★` : ''}</div>
        </div>
      </div>${renderComparisonTable(rows)}`;
    } else if (ui.tab === 'extensions') {
      bodyHtml = renderDetailedCards(rows.filter((r) => r.kind === 'extension'));
    } else if (ui.tab === 'packages') {
      bodyHtml = renderDetailedCards(rows.filter((r) => r.kind !== 'extension'));
    } else if (ui.tab === 'tracker') {
      bodyHtml = renderTrackerTab();
    } else if (ui.tab === 'history') {
      bodyHtml = renderHistoryTab();
    }

    root.innerHTML = `${renderHeader()}${rateBanner}${banner}${renderKpis()}<nav class="tabs" role="tablist">${tabsHtml}</nav>${bodyHtml}`;
    bindEvents();
    if (activeSearchFocused) {
      const inp = document.getElementById('searchInput');
      if (inp) { inp.focus(); inp.setSelectionRange(selStart, selStart); }
    }
  }

  function bindEvents() {
    document.querySelectorAll('[data-tab]').forEach((el) => el.addEventListener('click', () => {
      ui.tab = el.dataset.tab;
      persistUi();
      render();
    }));
    document.querySelectorAll('[data-scope]').forEach((el) => el.addEventListener('click', () => {
      ui.scope = el.dataset.scope;
      persistUi();
      vscode.postMessage({ type: 'setViewPrefs', scope: ui.scope, range: ui.range });
    }));
    document.querySelectorAll('[data-range]').forEach((el) => el.addEventListener('click', () => {
      ui.range = Number(el.dataset.range);
      persistUi();
      vscode.postMessage({ type: 'setViewPrefs', scope: ui.scope, range: ui.range });
    }));
    document.querySelectorAll('[data-sort]').forEach((el) => el.addEventListener('click', () => {
      const col = el.dataset.sort;
      if (ui.sortBy === col) ui.sortDir = ui.sortDir === 'desc' ? 'asc' : 'desc';
      else { ui.sortBy = col; ui.sortDir = col === 'label' ? 'asc' : 'desc'; }
      persistUi();
      render();
    }));
    document.querySelectorAll('[data-action]').forEach((el) => el.addEventListener('click', () => {
      vscode.postMessage({ type: 'action', action: el.dataset.action });
    }));
    document.querySelectorAll('[data-open-detail]').forEach((el) => el.addEventListener('click', () => {
      vscode.postMessage({ type: 'openDetail', id: el.dataset.openDetail, tab: el.dataset.detailTab });
    }));
    document.querySelectorAll('[data-open]').forEach((el) => el.addEventListener('click', () => {
      vscode.postMessage({ type: 'openUrl', url: el.dataset.open });
    }));
    document.querySelectorAll('[data-remove]').forEach((el) => el.addEventListener('click', () => {
      vscode.postMessage({ type: 'removeItem', id: el.dataset.remove });
    }));
    document.querySelectorAll('[data-toggle-watch]').forEach((el) => el.addEventListener('click', () => {
      vscode.postMessage({ type: 'toggleWatchlist', id: el.dataset.toggleWatch });
    }));
    const search = document.getElementById('searchInput');
    if (search) {
      search.addEventListener('input', () => {
        ui.search = search.value;
        render();
      });
    }
  }

  window.addEventListener('message', (ev) => {
    if (!ev.data) return;
    if (ev.data.type === 'navigate') {
      ui.tab = ev.data.tab || 'extensions';
      ui.focusId = ev.data.id || '';
      persistUi();
      render();
      if (ui.focusId) {
        const card = document.getElementById(`card-${ui.focusId.replace(/[^a-zA-Z0-9_-]/g, '-')}`);
        if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }
    if (ev.data.type !== 'state') return;
    state = ev.data.payload;
    render();
  });

  render();
  vscode.postMessage({ type: 'ready', scope: ui.scope, range: ui.range });
})();
