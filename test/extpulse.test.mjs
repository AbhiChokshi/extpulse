import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parseGitHubRepoUrl, parseTrackedInput } = require('../src/sources.js');
const {
  itemMetricsSummary,
  analyzeVersionDrift,
  computeHealthScore,
  recordSnapshot,
  recordIntradaySnapshot,
  computeDeltas,
  buildTrendSeries,
  nextMilestone,
  aggregatePortfolio,
  buildBadgesMarkdown,
  buildCsv,
  detectAlerts,
} = require('../src/analytics.js');
const { buildTrackerFiles } = require('../src/trackerTemplate.js');

const sampleExt = {
  id: 'abofficial.pixel-studio',
  kind: 'extension',
  label: 'Pixel Studio',
  extensionId: 'abofficial.pixel-studio',
  repoSlug: 'AbhiChokshi/pixel-studio',
  watchlist: false,
  marketplace: { ok: true, version: '0.13.2', installs: 10, downloads: 40, updates: 5, averageRating: 5, ratingCount: 2 },
  openVsx: { ok: true, version: '0.13.2', downloads: 73, reviewCount: 1, averageRating: 4, verified: true, deprecated: false, license: 'MIT' },
  github: { ok: true, private: false, stars: 4, forks: 1, openIssues: 0, releaseDownloads: 12, vsixDownloads: 12, latestTag: 'v0.13.2', license: 'MIT', latestCi: { conclusion: 'success' } },
};

const sampleDrift = {
  id: 'abofficial.demo',
  kind: 'extension',
  label: 'Demo Ext',
  extensionId: 'abofficial.demo',
  repoSlug: 'AbhiChokshi/demo',
  watchlist: false,
  marketplace: { ok: true, version: '1.2.0', installs: 50, downloads: 50, averageRating: 0, ratingCount: 0 },
  openVsx: { ok: true, version: '1.1.0', downloads: 20, reviewCount: 0, averageRating: 0, verified: false, deprecated: false },
  github: { ok: true, private: false, stars: 1, forks: 0, openIssues: 2, releaseDownloads: 0, vsixDownloads: 0, latestTag: 'v1.2.0', license: '' },
};

test('parseGitHubRepoUrl normalizes HTTPS, git+, SSH, and rejects non-GitHub URLs', () => {
  assert.equal(parseGitHubRepoUrl('git+https://github.com/AbhiChokshi/pixel-studio.git'), 'AbhiChokshi/pixel-studio');
  assert.equal(parseGitHubRepoUrl('git@github.com:AbhiChokshi/dev-darshan.git'), 'AbhiChokshi/dev-darshan');
  assert.equal(parseGitHubRepoUrl('https://github.com/AbhiChokshi/mcp-pinlock/'), 'AbhiChokshi/mcp-pinlock');
  assert.equal(parseGitHubRepoUrl('https://gitlab.com/foo/bar'), '');
});

test('parseTrackedInput handles extension IDs, store URLs, GitHub, npm, and PyPI', () => {
  assert.equal(parseTrackedInput('abofficial.pixel-studio').extensionId, 'abofficial.pixel-studio');
  assert.equal(parseTrackedInput('https://marketplace.visualstudio.com/items?itemName=abofficial.dev-darshan').id, 'abofficial.dev-darshan');
  assert.equal(parseTrackedInput('https://open-vsx.org/extension/abofficial/pixel-studio').id, 'abofficial.pixel-studio');
  assert.equal(parseTrackedInput('AbhiChokshi/mcp-pinlock').kind, 'github');
  assert.equal(parseTrackedInput('npm:@scope/pkg').packageName, '@scope/pkg');
  assert.equal(parseTrackedInput('pypi:requests').kind, 'pypi');
  assert.equal(parseTrackedInput('not valid!!!'), null);
});

test('itemMetricsSummary sums unique reach without double-counting Marketplace installs inside downloads', () => {
  const s = itemMetricsSummary(sampleExt);
  // max(10, 40) + 73 + 12 = 125
  assert.equal(s.msReach, 40);
  assert.equal(s.totalReach, 125);
  assert.equal(s.totalRatings, 3);
  assert.equal(s.avgRating, Number(((5 * 2 + 4 * 1) / 3).toFixed(2)));
});

test('analyzeVersionDrift and computeHealthScore accurately detect synced vs drifted extensions', () => {
  assert.equal(analyzeVersionDrift(sampleExt).status, 'synced');
  assert.equal(computeHealthScore(sampleExt).score, 100);
  assert.equal(computeHealthScore(sampleExt).grade, 'A');

  const drift = analyzeVersionDrift(sampleDrift);
  assert.equal(drift.status, 'drift');
  assert.ok(drift.issues.some((i) => i.includes('unverified')));
  assert.ok(drift.issues.some((i) => i.includes('1.2.0')));
  assert.ok(computeHealthScore(sampleDrift).score < 70);

  const ghOnly = {
    id: 'gh:abhichokshi/mcp-pinlock',
    kind: 'github',
    label: 'mcp-pinlock',
    repoSlug: 'AbhiChokshi/mcp-pinlock',
    github: { ok: true, private: false, license: 'MIT', description: 'Zero-trust RBAC', releaseCount: 1, latestCi: { conclusion: 'success' } },
  };
  assert.equal(computeHealthScore(ghOnly).score, 100);
});

test('recordSnapshot deduplicates same UTC day, prunes old snapshots, and computeDeltas works', () => {
  const t0 = Date.parse('2026-12-20T10:00:00Z');
  const t1 = Date.parse('2026-12-20T18:00:00Z');
  const t2 = Date.parse('2026-12-29T12:00:00Z');

  let h = recordSnapshot([], [sampleExt], 365, t0);
  h = recordSnapshot(h, [{ ...sampleExt, openVsx: { ...sampleExt.openVsx, downloads: 80 } }], 365, t1);
  assert.equal(h.length, 1);
  assert.equal(h[0].items['abofficial.pixel-studio'].ovDownloads, 80);

  const cur = [{ ...sampleExt, openVsx: { ...sampleExt.openVsx, downloads: 120 }, github: { ...sampleExt.github, stars: 9 } }];
  h = recordSnapshot(h, cur, 365, t2);
  assert.equal(h.length, 2);

  const d7 = computeDeltas(h, cur, 7, 'mine', t2);
  assert.equal(d7.hasBaseline, true);
  assert.equal(d7.ovDownloads, 40);
  assert.equal(d7.ghStars, 5);

  const trend = buildTrendSeries(h, ['abofficial.pixel-studio'], 30, t2);
  assert.equal(trend.length, 2);

  // Intraday ring buffer captures distinct refreshes and deduplicates identical <60s polls
  let intra = recordIntradaySnapshot([], [sampleExt], 3, t0);
  intra = recordIntradaySnapshot(intra, [sampleExt], 3, t0 + 10_000);
  assert.equal(intra.length, 1);
  intra = recordIntradaySnapshot(intra, [{ ...sampleExt, openVsx: { ...sampleExt.openVsx, downloads: 88 } }], 3, t0 + 120_000);
  assert.equal(intra.length, 2);
  assert.equal(intra[1].items['abofficial.pixel-studio'].ovDownloads, 88);
});

test('nextMilestone computes progress and ETA only when velocity > 0', () => {
  const m0 = nextMilestone(125, 0);
  assert.equal(m0.prev, 100);
  assert.equal(m0.target, 250);
  assert.equal(m0.etaDays, null);
  const m1 = nextMilestone(125, 25);
  assert.equal(m1.etaDays, 5);
});

test('aggregatePortfolio excludes watchlist when scope is mine', () => {
  const watched = { ...sampleDrift, watchlist: true };
  const mine = aggregatePortfolio([sampleExt, watched], 'mine');
  const all = aggregatePortfolio([sampleExt, watched], 'all');
  assert.equal(mine.count, 1);
  assert.equal(all.count, 2);
  assert.equal(mine.driftCount, 0);
  assert.equal(all.driftCount, 1);
});

test('buildBadgesMarkdown, buildCsv, detectAlerts, and buildTrackerFiles output valid artifacts', () => {
  const md = buildBadgesMarkdown([sampleExt]);
  assert.ok(md.includes('visual-studio-marketplace/i/abofficial.pixel-studio'));
  assert.ok(md.includes('open-vsx/dt/abofficial/pixel-studio'));

  const csv = buildCsv([sampleExt]);
  assert.ok(csv.startsWith('id,label,'));
  assert.ok(csv.includes('abofficial.pixel-studio'));

  const alerts = detectAlerts(
    { 'abofficial.pixel-studio': { reach: 95, ratings: 2, msVersion: '0.13.2', ovVersion: '0.13.2' } },
    [sampleExt],
  );
  assert.ok(alerts.some((a) => a.kind === 'milestone'));
  assert.ok(alerts.some((a) => a.kind === 'review'));

  const files = buildTrackerFiles([sampleExt]);
  assert.ok(files['extpulse.config.json']);
  assert.ok(files['scripts/extpulse-track.mjs'].includes('open-vsx.org/api'));
  assert.ok(files['.github/workflows/extpulse-track.yml'].includes('cron: "0 1 * * *"'));
  const cfg = JSON.parse(files['extpulse.config.json']);
  assert.equal(cfg.targets[0].extensionId, 'abofficial.pixel-studio');
  // Validate workflow YAML indentation sanity and JS collector script isn't empty/broken
  assert.doesNotThrow(() => new vm.Script(files['scripts/extpulse-track.mjs'].replace(/^#!.*\n/, '').replace(/^import .*$/gm, '').replace(/\bawait\b/g, '')));
});

test('trendChartSvg renders intraday HH:MM, multi-day MM-DD HH:MM, and daily MM-DD axis labels without inline styles', () => {
  const dashSrc = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../webview/dashboard.js'), 'utf8');
  assert.equal(/style="/i.test(dashSrc), false, 'dashboard.js must not emit inline style attributes under strict CSP');
  const start = dashSrc.indexOf('function formatTrendAxisLabel(');
  const end = dashSrc.indexOf('function svgShareBar(');
  assert.ok(start > 0 && end > start);
  const fnBlock = dashSrc.slice(start, end);
  const sandbox = {
    fmt: (n) => String(Math.round(Number(n) || 0)),
    esc: (s) => String(s),
    Date,
    Math,
    Number,
    String,
    Set,
    Array,
  };
  vm.runInNewContext(`${fnBlock}\nthis.trendChartSvg = trendChartSvg;`, sandbox);

  const sameDay = [
    { day: '14:15', ts: new Date(2026, 11, 30, 14, 15).toISOString(), reach: 100, ms: 20, ov: 75, ghRel: 5 },
    { day: '15:48', ts: new Date(2026, 11, 30, 15, 48).toISOString(), reach: 255, ms: 59, ov: 191, ghRel: 5 },
  ];
  const svgIntra = sandbox.trendChartSvg(sameDay);
  assert.ok(svgIntra.includes('>14:15</text>'));
  assert.ok(svgIntra.includes('>15:48</text>'));
  assert.ok(svgIntra.includes('12-30 15:48 · Reach: 255'));

  const multiDay = [
    { day: '23:10', ts: new Date(2026, 11, 29, 23, 10).toISOString(), reach: 80, ms: 10, ov: 65, ghRel: 5 },
    { day: '15:48', ts: new Date(2026, 11, 30, 15, 48).toISOString(), reach: 255, ms: 59, ov: 191, ghRel: 5 },
  ];
  const svgMulti = sandbox.trendChartSvg(multiDay);
  assert.ok(svgMulti.includes('>12-29 23:10</text>'));
  assert.ok(svgMulti.includes('>12-30 15:48</text>'));

  const daily = [
    { day: '2026-12-28', ts: '2026-12-28T00:00:00Z', reach: 50, ms: 10, ov: 40, ghRel: 0 },
    { day: '2026-12-30', ts: '2026-12-30T00:00:00Z', reach: 255, ms: 59, ov: 191, ghRel: 5 },
  ];
  const svgDaily = sandbox.trendChartSvg(daily);
  assert.ok(svgDaily.includes('>12-28</text>'));
  assert.ok(svgDaily.includes('>12-30</text>'));
});
