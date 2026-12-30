'use strict';

const MILESTONES = [50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000, 250000, 500000, 1000000];

function cleanVersion(v) {
  return String(v || '').trim().replace(/^v/i, '');
}

function itemMetricsSummary(entry) {
  const ms = entry && entry.marketplace && entry.marketplace.ok ? entry.marketplace : null;
  const ov = entry && entry.openVsx && entry.openVsx.ok ? entry.openVsx : null;
  const gh = entry && entry.github && entry.github.ok ? entry.github : null;
  const npm = entry && entry.npm && entry.npm.ok ? entry.npm : null;
  const pypi = entry && entry.pypi && entry.pypi.ok ? entry.pypi : null;

  const msInstalls = ms ? ms.installs : 0;
  const msDownloads = ms ? ms.downloads : 0;
  const ovDownloads = ov ? ov.downloads : 0;
  const ghReleaseDl = gh ? gh.releaseDownloads : 0;
  const ghVsixDl = gh ? gh.vsixDownloads : 0;
  const pkgMonthDl = (npm ? npm.downloadsMonth : 0) + (pypi ? pypi.downloadsMonth : 0);

  // Combined reach counts unique downloads/installs without double-counting ms.installs inside ms.downloads
  const msReach = Math.max(msInstalls, msDownloads);
  const totalReach = msReach + ovDownloads + ghReleaseDl + pkgMonthDl;

  const ratingSources = [];
  if (ms && ms.ratingCount > 0) ratingSources.push({ rating: ms.averageRating, count: ms.ratingCount });
  if (ov && ov.reviewCount > 0 && ov.averageRating > 0) ratingSources.push({ rating: ov.averageRating, count: ov.reviewCount });
  const totalRatings = ratingSources.reduce((s, r) => s + r.count, 0);
  const avgRating = totalRatings > 0
    ? Number((ratingSources.reduce((s, r) => s + r.rating * r.count, 0) / totalRatings).toFixed(2))
    : 0;

  return {
    msInstalls,
    msDownloads,
    msUpdates: ms ? ms.updates : 0,
    msReach,
    ovDownloads,
    ghStars: gh ? gh.stars : 0,
    ghForks: gh ? gh.forks : 0,
    ghOpenIssues: gh ? gh.openIssues : 0,
    ghReleaseDl,
    ghVsixDl,
    pkgMonthDl,
    pkgWeekDl: (npm ? npm.downloadsWeek : 0) + (pypi ? pypi.downloadsWeek : 0),
    pkgDayDl: (npm ? npm.downloadsDay : 0) + (pypi ? pypi.downloadsDay : 0),
    totalReach,
    totalRatings,
    avgRating,
    msVersion: ms ? cleanVersion(ms.version) : '',
    ovVersion: ov ? cleanVersion(ov.version) : '',
    ghVersion: gh ? cleanVersion(gh.latestTag) : '',
    pkgVersion: (npm && cleanVersion(npm.version)) || (pypi && cleanVersion(pypi.version)) || '',
  };
}

function analyzeVersionDrift(entry) {
  const s = itemMetricsSummary(entry);
  if (entry.kind !== 'extension') {
    const issues = [];
    if (s.pkgVersion && s.ghVersion && s.pkgVersion !== s.ghVersion) {
      issues.push(`Registry v${s.pkgVersion} ≠ GitHub v${s.ghVersion}`);
    }
    return {
      status: issues.length ? 'drift' : 'synced',
      label: issues.length ? 'DRIFT' : 'IN SYNC',
      issues,
    };
  }

  const issues = [];
  const hasMs = Boolean(s.msVersion);
  const hasOv = Boolean(s.ovVersion);

  if (!hasMs) issues.push('Missing on VS Code Marketplace');
  if (!hasOv) issues.push('Missing on Open VSX');
  if (entry.openVsx && entry.openVsx.ok && !entry.openVsx.verified) {
    issues.push('Open VSX namespace unverified');
  }
  if (entry.openVsx && entry.openVsx.ok && entry.openVsx.deprecated) {
    issues.push('Deprecated on Open VSX');
  }
  if (hasMs && hasOv && s.msVersion !== s.ovVersion) {
    issues.push(`VS Code v${s.msVersion} ≠ Open VSX v${s.ovVersion}`);
  }
  if (s.ghVersion && ((hasMs && s.ghVersion !== s.msVersion) || (hasOv && s.ghVersion !== s.ovVersion))) {
    issues.push(`GitHub Release v${s.ghVersion} differs from store`);
  }

  const status = (!hasMs && !hasOv)
    ? 'missing'
    : (issues.length ? 'drift' : 'synced');
  return {
    status,
    label: status === 'synced' ? 'IN SYNC' : (status === 'missing' ? 'UNPUBLISHED' : 'DRIFT'),
    issues,
  };
}

function computeHealthScore(entry) {
  const checks = [];
  const drift = analyzeVersionDrift(entry);
  const gh = entry && entry.github && entry.github.ok ? entry.github : null;
  const ov = entry && entry.openVsx && entry.openVsx.ok ? entry.openVsx : null;
  const ms = entry && entry.marketplace && entry.marketplace.ok ? entry.marketplace : null;

  if (entry.kind === 'extension') {
    checks.push({ label: 'VS Code Marketplace live', pass: Boolean(ms), weight: 25 });
    checks.push({ label: 'Open VSX live', pass: Boolean(ov), weight: 20 });
    checks.push({ label: 'Open VSX namespace verified', pass: Boolean(ov && ov.verified), weight: 10 });
    checks.push({ label: 'Versions in sync across stores', pass: drift.status === 'synced', weight: 15 });
    checks.push({ label: 'Public GitHub repo linked', pass: Boolean(gh && !gh.private), weight: 15 });
    checks.push({ label: 'OSI license detected', pass: Boolean((gh && gh.license) || (ov && ov.license)), weight: 5 });
    checks.push({ label: 'Latest CI passing', pass: Boolean(gh && gh.latestCi && gh.latestCi.conclusion === 'success'), weight: 10 });
  } else if (entry.kind === 'github') {
    checks.push({ label: 'Public GitHub repo live', pass: Boolean(gh && !gh.private), weight: 35 });
    checks.push({ label: 'OSI license detected', pass: Boolean(gh && gh.license), weight: 15 });
    checks.push({ label: 'Latest CI passing', pass: Boolean(gh && gh.latestCi && gh.latestCi.conclusion === 'success'), weight: 25 });
    checks.push({ label: 'Description set', pass: Boolean(gh && gh.description), weight: 10 });
    checks.push({ label: 'Releases published', pass: Boolean(gh && gh.releaseCount > 0), weight: 15 });
  } else {
    const live = Boolean((entry.npm && entry.npm.ok) || (entry.pypi && entry.pypi.ok));
    checks.push({ label: 'Package registry live', pass: live, weight: 45 });
    checks.push({ label: 'Release tag matches registry', pass: drift.status === 'synced', weight: 25 });
    checks.push({ label: 'Public GitHub repo linked', pass: Boolean(gh && !gh.private), weight: 15 });
    checks.push({ label: 'OSI license detected', pass: Boolean((gh && gh.license) || (entry.npm && entry.npm.license)), weight: 5 });
    checks.push({ label: 'Latest CI passing', pass: Boolean(gh && gh.latestCi && gh.latestCi.conclusion === 'success'), weight: 10 });
  }

  const score = checks.reduce((sum, c) => sum + (c.pass ? c.weight : 0), 0);
  const grade = score >= 90 ? 'A' : (score >= 75 ? 'B' : (score >= 60 ? 'C' : (score >= 40 ? 'D' : 'F')));
  return { score, grade, checks };
}

function dayKey(ts = Date.now()) {
  const d = new Date(ts);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function recordSnapshot(history, items, retentionDays = 365, nowMs = Date.now()) {
  const bucket = dayKey(nowMs);
  const next = Array.isArray(history) ? history.filter((h) => h && h.day) : [];
  const snapshotItems = {};
  for (const entry of items || []) {
    if (!entry || !entry.id) continue;
    const s = itemMetricsSummary(entry);
    snapshotItems[entry.id] = {
      reach: s.totalReach,
      msInstalls: s.msInstalls,
      msDownloads: s.msDownloads,
      ovDownloads: s.ovDownloads,
      ghStars: s.ghStars,
      ghForks: s.ghForks,
      ghReleaseDl: s.ghReleaseDl,
      pkgMonthDl: s.pkgMonthDl,
      ratings: s.totalRatings,
      avgRating: s.avgRating,
      msVersion: s.msVersion,
      ovVersion: s.ovVersion,
      ghVersion: s.ghVersion,
      watchlist: Boolean(entry.watchlist),
    };
  }
  const snap = { day: bucket, ts: new Date(nowMs).toISOString(), items: snapshotItems };
  const idx = next.findIndex((h) => h.day === bucket);
  if (idx >= 0) next[idx] = snap;
  else next.push(snap);
  next.sort((a, b) => a.day.localeCompare(b.day));

  const cutoff = nowMs - Math.max(7, retentionDays) * 86400000;
  return next.filter((h) => {
    const t = Date.parse(h.ts || `${h.day}T00:00:00Z`);
    return Number.isFinite(t) ? t >= cutoff : true;
  });
}

function computeDeltas(history, currentItems, daysBack, scope = 'mine', nowMs = Date.now()) {
  if (!Array.isArray(history) || history.length < 2) {
    return { hasBaseline: false, days: daysBack, reach: 0, msReach: 0, ovDownloads: 0, ghStars: 0, ghReleaseDl: 0 };
  }
  const targetMs = nowMs - daysBack * 86400000;
  const todayKey = dayKey(nowMs);
  const candidates = history.filter((h) => h && h.day !== todayKey);
  if (!candidates.length) {
    return { hasBaseline: false, days: daysBack, reach: 0, msReach: 0, ovDownloads: 0, ghStars: 0, ghReleaseDl: 0 };
  }
  // Pick closest snapshot on or before targetMs; otherwise earliest available prior snapshot
  let base = candidates[0];
  for (const h of candidates) {
    const t = Date.parse(h.ts || `${h.day}T00:00:00Z`);
    if (t <= targetMs) base = h;
  }

  const keep = (item) => scope === 'all' ? true : (scope === 'watchlist' ? Boolean(item.watchlist) : !item.watchlist);
  const curTotals = { reach: 0, msReach: 0, ovDownloads: 0, ghStars: 0, ghReleaseDl: 0 };
  const oldTotals = { reach: 0, msReach: 0, ovDownloads: 0, ghStars: 0, ghReleaseDl: 0 };
  for (const item of currentItems || []) {
    if (!keep(item)) continue;
    const s = itemMetricsSummary(item);
    curTotals.reach += s.totalReach;
    curTotals.msReach += s.msReach;
    curTotals.ovDownloads += s.ovDownloads;
    curTotals.ghStars += s.ghStars;
    curTotals.ghReleaseDl += s.ghReleaseDl;
    const old = (base.items && base.items[item.id]) || null;
    if (old) {
      oldTotals.reach += Number(old.reach) || 0;
      oldTotals.msReach += Math.max(Number(old.msInstalls) || 0, Number(old.msDownloads) || 0);
      oldTotals.ovDownloads += Number(old.ovDownloads) || 0;
      oldTotals.ghStars += Number(old.ghStars) || 0;
      oldTotals.ghReleaseDl += Number(old.ghReleaseDl) || 0;
    }
  }
  return {
    hasBaseline: true,
    baselineDay: base.day,
    days: daysBack,
    reach: curTotals.reach - oldTotals.reach,
    msReach: curTotals.msReach - oldTotals.msReach,
    ovDownloads: curTotals.ovDownloads - oldTotals.ovDownloads,
    ghStars: curTotals.ghStars - oldTotals.ghStars,
    ghReleaseDl: curTotals.ghReleaseDl - oldTotals.ghReleaseDl,
  };
}

function recordIntradaySnapshot(intraday, items, maxPoints = 48, nowMs = Date.now()) {
  const next = Array.isArray(intraday) ? intraday.filter((h) => h && h.ts && h.items) : [];
  const snapshotItems = {};
  for (const entry of items || []) {
    if (!entry || !entry.id) continue;
    const s = itemMetricsSummary(entry);
    snapshotItems[entry.id] = {
      reach: s.totalReach,
      msInstalls: s.msInstalls,
      msDownloads: s.msDownloads,
      ovDownloads: s.ovDownloads,
      ghStars: s.ghStars,
      ghReleaseDl: s.ghReleaseDl,
      pkgMonthDl: s.pkgMonthDl,
      watchlist: Boolean(entry.watchlist),
    };
  }
  const iso = new Date(nowMs).toISOString();
  const dt = new Date(nowMs);
  const label = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
  const last = next[next.length - 1];
  if (last) {
    const lastMs = Date.parse(last.ts);
    const sameTotals = JSON.stringify(last.items) === JSON.stringify(snapshotItems);
    if (Number.isFinite(lastMs) && nowMs - lastMs < 60 * 1000 && sameTotals) {
      return next;
    }
  }
  next.push({ day: label, ts: iso, items: snapshotItems });
  return next.slice(-Math.max(2, maxPoints));
}

function buildTrendSeries(history, itemIds, rangeDays = 30, nowMs = Date.now()) {
  const cutoff = rangeDays > 0 ? nowMs - rangeDays * 86400000 : 0;
  const rows = (history || []).filter((h) => {
    if (!h || !h.day) return false;
    if (!cutoff) return true;
    return Date.parse(h.ts || `${h.day}T00:00:00Z`) >= cutoff;
  });
  const allowed = itemIds ? new Set(itemIds) : null;
  return rows.map((h) => {
    let reach = 0, ms = 0, ov = 0, ghRel = 0, stars = 0;
    for (const [id, v] of Object.entries(h.items || {})) {
      if (allowed && !allowed.has(id)) continue;
      reach += Number(v.reach) || 0;
      ms += Math.max(Number(v.msInstalls) || 0, Number(v.msDownloads) || 0);
      ov += Number(v.ovDownloads) || 0;
      ghRel += Number(v.ghReleaseDl) || 0;
      stars += Number(v.ghStars) || 0;
    }
    return { day: h.day, ts: h.ts || '', reach, ms, ov, ghRel, stars };
  });
}

function nextMilestone(currentValue, dailyVelocity = 0) {
  const val = Math.max(0, Number(currentValue) || 0);
  const target = MILESTONES.find((m) => m > val) || Math.ceil((val + 1) / 500000) * 500000;
  const prev = [...MILESTONES].reverse().find((m) => m <= val) || 0;
  const span = Math.max(1, target - prev);
  const pct = Math.max(0, Math.min(100, Math.round(((val - prev) / span) * 100)));
  const remaining = Math.max(0, target - val);
  const etaDays = dailyVelocity > 0 ? Math.ceil(remaining / dailyVelocity) : null;
  return { current: val, prev, target, remaining, pct, etaDays };
}

function aggregatePortfolio(items, scope = 'mine') {
  const filtered = (items || []).filter((i) => scope === 'all' ? true : (scope === 'watchlist' ? Boolean(i.watchlist) : !i.watchlist));
  let totalReach = 0, msInstalls = 0, msDownloads = 0, msReach = 0, ovDownloads = 0;
  let ghStars = 0, ghForks = 0, ghOpenIssues = 0, ghReleaseDl = 0, ghVsixDl = 0, pkgMonthDl = 0;
  let driftCount = 0, healthSum = 0, ratingWeighted = 0, ratingTotal = 0;

  for (const item of filtered) {
    const s = itemMetricsSummary(item);
    const d = analyzeVersionDrift(item);
    const h = computeHealthScore(item);
    totalReach += s.totalReach;
    msInstalls += s.msInstalls;
    msDownloads += s.msDownloads;
    msReach += s.msReach;
    ovDownloads += s.ovDownloads;
    ghStars += s.ghStars;
    ghForks += s.ghForks;
    ghOpenIssues += s.ghOpenIssues;
    ghReleaseDl += s.ghReleaseDl;
    ghVsixDl += s.ghVsixDl;
    pkgMonthDl += s.pkgMonthDl;
    if (d.status !== 'synced') driftCount++;
    healthSum += h.score;
    if (s.totalRatings > 0) {
      ratingWeighted += s.avgRating * s.totalRatings;
      ratingTotal += s.totalRatings;
    }
  }

  const shareBase = Math.max(1, totalReach);
  return {
    count: filtered.length,
    totalReach,
    msInstalls,
    msDownloads,
    msReach,
    ovDownloads,
    ghStars,
    ghForks,
    ghOpenIssues,
    ghReleaseDl,
    ghVsixDl,
    pkgMonthDl,
    driftCount,
    avgHealth: filtered.length ? Math.round(healthSum / filtered.length) : 0,
    avgRating: ratingTotal > 0 ? Number((ratingWeighted / ratingTotal).toFixed(2)) : 0,
    ratingTotal,
    shares: {
      ms: Math.round((msReach / shareBase) * 100),
      ovsx: Math.round((ovDownloads / shareBase) * 100),
      ghRel: Math.round((ghReleaseDl / shareBase) * 100),
      pkg: Math.round((pkgMonthDl / shareBase) * 100),
    },
  };
}

function buildBadgesMarkdown(items) {
  const lines = [];
  for (const item of (items || []).filter((i) => !i.watchlist)) {
    const title = item.label || item.id;
    const parts = [];
    if (item.extensionId) {
      const id = encodeURIComponent(item.extensionId);
      parts.push(`[![VS Code Marketplace Installs](https://img.shields.io/visual-studio-marketplace/i/${id}?label=VS%20Code%20Installs&color=38bdf8)](https://marketplace.visualstudio.com/items?itemName=${id})`);
      parts.push(`[![Open VSX Downloads](https://img.shields.io/open-vsx/dt/${encodeURIComponent(item.extensionId.split('.')[0])}/${encodeURIComponent(item.extensionId.split('.').slice(1).join('.'))}?label=Open%20VSX%20Downloads&color=a78bfa)](https://open-vsx.org/extension/${encodeURIComponent(item.extensionId.split('.')[0])}/${encodeURIComponent(item.extensionId.split('.').slice(1).join('.'))})`);
    }
    if (item.npm && item.npm.ok) {
      const p = encodeURIComponent(item.npm.name);
      parts.push(`[![npm downloads](https://img.shields.io/npm/dm/${p}?color=ef4444)](https://www.npmjs.com/package/${p})`);
    }
    if (item.pypi && item.pypi.ok) {
      const p = encodeURIComponent(item.pypi.name);
      parts.push(`[![PyPI downloads](https://img.shields.io/pypi/dm/${p}?color=3b82f6)](https://pypi.org/project/${p}/)`);
    }
    if (item.repoSlug) {
      parts.push(`[![GitHub Stars](https://img.shields.io/github/stars/${item.repoSlug}?style=flat&color=22c55e)](https://github.com/${item.repoSlug})`);
      parts.push(`[![GitHub Release Downloads](https://img.shields.io/github/downloads/${item.repoSlug}/total?color=f59e0b)](https://github.com/${item.repoSlug}/releases)`);
    }
    if (parts.length) lines.push(`### ${title}\n${parts.join(' ')}`);
  }
  return lines.join('\n\n') || '_No owned items tracked yet._';
}

function buildCsv(items) {
  const escCsv = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const headers = [
    'id', 'label', 'kind', 'watchlist', 'total_reach',
    'vscode_version', 'vscode_installs', 'vscode_downloads', 'vscode_rating',
    'openvsx_version', 'openvsx_downloads', 'openvsx_verified', 'openvsx_rating',
    'github_repo', 'github_stars', 'github_forks', 'github_open_issues', 'github_release_downloads', 'github_vsix_downloads',
    'pkg_version', 'pkg_month_downloads', 'drift_status', 'health_score', 'fetched_at',
  ];
  const rows = [headers.join(',')];
  for (const item of items || []) {
    const s = itemMetricsSummary(item);
    const d = analyzeVersionDrift(item);
    const h = computeHealthScore(item);
    rows.push([
      item.id, item.label, item.kind, item.watchlist ? 'true' : 'false', s.totalReach,
      s.msVersion, s.msInstalls, s.msDownloads, item.marketplace && item.marketplace.ok ? item.marketplace.averageRating : '',
      s.ovVersion, s.ovDownloads, item.openVsx && item.openVsx.ok ? item.openVsx.verified : '', item.openVsx && item.openVsx.ok ? item.openVsx.averageRating : '',
      item.repoSlug || '', s.ghStars, s.ghForks, s.ghOpenIssues, s.ghReleaseDl, s.ghVsixDl,
      s.pkgVersion, s.pkgMonthDl, d.label, h.score, item.fetchedAt || '',
    ].map(escCsv).join(','));
  }
  return rows.join('\n') + '\n';
}

function detectAlerts(prevItemsMap, nextItems) {
  const alerts = [];
  for (const item of nextItems || []) {
    if (item.watchlist) continue;
    const prev = prevItemsMap && prevItemsMap[item.id];
    const s = itemMetricsSummary(item);
    const drift = analyzeVersionDrift(item);
    if (!prev) continue;
    // Milestone crossed
    for (const m of MILESTONES) {
      if ((prev.reach || 0) < m && s.totalReach >= m) {
        alerts.push({ kind: 'milestone', item: item.label, message: `${item.label} crossed ${m.toLocaleString()} combined downloads!` });
        break;
      }
    }
    // New review received
    if (s.totalRatings > (prev.ratings || 0)) {
      alerts.push({ kind: 'review', item: item.label, message: `${item.label} received a new rating/review (${s.totalRatings} total).` });
    }
    // New drift introduced
    if (drift.status === 'drift' && prev.msVersion === prev.ovVersion && s.msVersion !== s.ovVersion) {
      alerts.push({ kind: 'drift', item: item.label, message: `${item.label} version drift: VS Code v${s.msVersion} ≠ Open VSX v${s.ovVersion}` });
    }
  }
  return alerts;
}

module.exports = {
  MILESTONES,
  cleanVersion,
  itemMetricsSummary,
  analyzeVersionDrift,
  computeHealthScore,
  dayKey,
  recordSnapshot,
  recordIntradaySnapshot,
  computeDeltas,
  buildTrendSeries,
  nextMilestone,
  aggregatePortfolio,
  buildBadgesMarkdown,
  buildCsv,
  detectAlerts,
};
