'use strict';

const vscode = require('vscode');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {
  parseTrackedInput,
  parseGitHubRepoUrl,
  discoverMarketplacePublisher,
  discoverOpenVsxNamespace,
  collectItemMetrics,
} = require('./src/sources');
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
} = require('./src/analytics');
const { buildTrackerFiles } = require('./src/trackerTemplate');

const SPONSOR_URL = 'https://github.com/sponsors/AbhiChokshi';
const SECRET_GH_TOKEN_KEY = 'extPulse.githubToken';
const STATE_ITEMS = 'extPulse.items';
const STATE_CACHE = 'extPulse.cache';
const STATE_HISTORY = 'extPulse.history';
const STATE_INTRADAY = 'extPulse.intraday';
const STATE_LAST_UPDATED = 'extPulse.lastUpdated';
const STATE_ALERTS = 'extPulse.alerts';

function escapeHtml(text) {
  return String(text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function fmt(n) {
  const v = Number(n) || 0;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 10_000) return `${(v / 1_000).toFixed(1)}K`;
  return v.toLocaleString();
}

function buildStandaloneHtmlReport(payload) {
  const rows = (payload.metrics || []).map((m) => `<tr>
    <td><strong>${escapeHtml(m.label)}</strong><br/><small>${escapeHtml(m.id)}</small></td>
    <td>${escapeHtml(m.kind)}</td>
    <td style="text-align:right"><strong>${fmt(m.summary.totalReach)}</strong></td>
    <td style="text-align:right">${fmt(m.summary.msReach)}</td>
    <td style="text-align:right">${fmt(m.summary.ovDownloads)}</td>
    <td style="text-align:right">${fmt(m.summary.ghStars)}</td>
    <td style="text-align:right">${fmt(m.summary.ghReleaseDl)}</td>
    <td style="text-align:right">${m.health.score} (${m.health.grade})</td>
    <td>${escapeHtml(m.drift.label)}</td>
  </tr>`).join('');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
  <title>ExtPulse Report — ${escapeHtml(payload.lastUpdated)}</title>
  <style>body{background:#0f172a;color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;max-width:1100px;margin:0 auto;padding:28px}
  h1{margin:0 0 6px}small,.muted{color:#94a3b8}.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:18px 0}
  .card{background:#1b2336;border:1px solid #334155;border-radius:8px;padding:14px}.val{font-size:24px;font-weight:700;margin-top:4px}
  table{width:100%;border-collapse:collapse;background:#1b2336;border:1px solid #334155;border-radius:8px;overflow:hidden}
  th,td{padding:10px 12px;border-bottom:1px solid #263248;font-size:13px;text-align:left}th{color:#94a3b8;font-size:11px;text-transform:uppercase}</style></head>
  <body><h1>ExtPulse Report</h1><div class="muted">Generated ${escapeHtml(payload.lastUpdated)}</div>
  <div class="kpis">
    <div class="card"><div class="muted">Combined Reach</div><div class="val">${fmt(payload.summary.totalReach)}</div></div>
    <div class="card"><div class="muted">Open VSX</div><div class="val">${fmt(payload.summary.ovDownloads)}</div></div>
    <div class="card"><div class="muted">VS Code Mkt</div><div class="val">${fmt(payload.summary.msReach)}</div></div>
    <div class="card"><div class="muted">GitHub Stars</div><div class="val">${fmt(payload.summary.ghStars)}</div></div>
  </div>
  <table><thead><tr><th>Project</th><th>Kind</th><th>Reach</th><th>VS Code</th><th>Open VSX</th><th>Stars</th><th>Rel DL</th><th>Health</th><th>Sync</th></tr></thead><tbody>${rows}</tbody></table>
  <p class="muted" style="margin-top:16px">Exported offline by ExtPulse.</p></body></html>`;
}

class ExtPulseController {
  constructor(context) {
    this.context = context;
    const gs = context.globalState;
    this.items = gs.get(STATE_ITEMS, []);
    this.cache = gs.get(STATE_CACHE, {});
    this.history = gs.get(STATE_HISTORY, []);
    this.intraday = gs.get(STATE_INTRADAY, []);
    this.lastUpdated = gs.get(STATE_LAST_UPDATED, '');
    this.alerts = gs.get(STATE_ALERTS, []);
    this.views = new Map();
    this.panel = null;
    this.busy = false;
    this.hasToken = false;
    this.scope = 'mine';
    this.range = 30;
    this.timer = null;

    this.statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 8);
    this.statusBar.command = 'extPulse.openDashboard';
    context.subscriptions.push(this.statusBar);
  }

  getConfig() {
    const cfg = vscode.workspace.getConfiguration('extPulse');
    return {
      position: cfg.get('position', 'activitybar'),
      refreshMinutes: Math.max(0, Number(cfg.get('refreshMinutes', 30)) || 0),
      historyDays: Math.max(7, Number(cfg.get('historyDays', 365)) || 365),
      showStatusBar: Boolean(cfg.get('showStatusBar', true)),
      milestoneAlerts: Boolean(cfg.get('milestoneAlerts', true)),
    };
  }

  async initTokenState() {
    const tok = await this.context.secrets.get(SECRET_GH_TOKEN_KEY);
    this.hasToken = Boolean(tok);
  }

  scheduleAutoRefresh() {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    const { refreshMinutes } = this.getConfig();
    if (refreshMinutes > 0) {
      this.timer = setInterval(() => {
        if (this.items.length > 0 && vscode.window.state.focused) {
          this.refreshAll(true);
        }
      }, refreshMinutes * 60 * 1000);
    }
  }

  buildHtml(webview, mode) {
    const nonce = crypto.randomBytes(16).toString('base64');
    const cssUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'webview', 'dashboard.css'));
    const jsUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'webview', 'dashboard.js'));
    const csp = [
      "default-src 'none'",
      `img-src ${webview.cspSource} data:`,
      `style-src ${webview.cspSource}`,
      `script-src 'nonce-${nonce}'`,
    ].join('; ');

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>ExtPulse</title>
  <link rel="stylesheet" href="${escapeHtml(cssUri.toString())}" />
</head>
<body data-mode="${escapeHtml(mode)}">
  <main class="app" id="app"></main>
  <script nonce="${nonce}" src="${escapeHtml(jsUri.toString())}"></script>
</body>
</html>`;
  }

  enrichMetrics() {
    return this.items.map((item) => {
      const cached = this.cache[item.id] || {
        id: item.id,
        kind: item.kind,
        label: item.label,
        watchlist: Boolean(item.watchlist),
        extensionId: item.extensionId || '',
        packageName: item.packageName || '',
        repoSlug: item.repo || '',
        marketplace: null,
        openVsx: null,
        github: null,
        npm: null,
        pypi: null,
      };
      cached.watchlist = Boolean(item.watchlist);
      const summary = itemMetricsSummary(cached);
      const drift = analyzeVersionDrift(cached);
      const health = computeHealthScore(cached);
      const d7 = computeDeltas(this.history, [cached], 7, 'all');
      const velocity = d7.hasBaseline ? Math.max(0, d7.reach / Math.max(1, 7)) : 0;
      const milestone = nextMilestone(summary.totalReach, velocity);
      return { ...cached, summary, drift, health, milestone };
    });
  }

  buildPayload() {
    const metrics = this.enrichMetrics();
    const summary = aggregatePortfolio(metrics, this.scope);
    const scopedIds = metrics
      .filter((m) => this.scope === 'all' ? true : (this.scope === 'watchlist' ? m.watchlist : !m.watchlist))
      .map((m) => m.id);
    const useIntraday = this.range === 1 || (this.history.length < 2 && this.intraday.length > 0);
    const trendSource = useIntraday ? this.intraday : this.history;
    const trendRange = this.range === 1 ? 1 : this.range;
    const trend = buildTrendSeries(trendSource, scopedIds, trendRange);
    const d7 = computeDeltas(this.history, metrics, 7, this.scope);
    const d30 = computeDeltas(this.history, metrics, 30, this.scope);
    return {
      items: this.items,
      metrics,
      history: this.history,
      intraday: this.intraday,
      trendMode: useIntraday ? 'intraday' : 'daily',
      summary,
      deltas: { d7, d30 },
      trend,
      alerts: this.alerts,
      lastUpdated: this.lastUpdated,
      busy: this.busy,
      hasToken: this.hasToken,
      trackerPreview: buildTrackerFiles(metrics),
    };
  }

  updateStatusBar() {
    if (!this.getConfig().showStatusBar) {
      this.statusBar.hide();
      return;
    }
    const mine = aggregatePortfolio(this.enrichMetrics(), 'mine');
    if (mine.count === 0) {
      this.statusBar.text = '$(pulse) ExtPulse';
      this.statusBar.tooltip = 'Click to open ExtPulse and track your extensions or repos';
      this.statusBar.show();
      return;
    }
    const driftTag = mine.driftCount > 0 ? ` · ${mine.driftCount} drift` : '';
    this.statusBar.text = `$(pulse) ${fmt(mine.totalReach)} DL · ${fmt(mine.ghStars)}★${driftTag}`;
    const tip = new vscode.MarkdownString();
    tip.appendMarkdown(`**ExtPulse — ${mine.count} tracked**\n\n`);
    tip.appendMarkdown(`- Combined Reach: **${fmt(mine.totalReach)}**\n`);
    tip.appendMarkdown(`- Open VSX: **${fmt(mine.ovDownloads)}**\n`);
    tip.appendMarkdown(`- VS Code Marketplace: **${fmt(mine.msReach)}**\n`);
    tip.appendMarkdown(`- GitHub Stars: **${fmt(mine.ghStars)}** · Release DL: **${fmt(mine.ghReleaseDl)}**\n`);
    tip.appendMarkdown(`- Drift alerts: **${mine.driftCount}** · Avg health: **${mine.avgHealth}/100**\n`);
    this.statusBar.tooltip = tip;
    this.statusBar.show();
  }

  broadcast() {
    const payload = this.buildPayload();
    for (const host of this.views.keys()) {
      host.webview.postMessage({ type: 'state', payload });
    }
    this.updateStatusBar();
  }

  attachWebview(host, mode) {
    host.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'webview')],
    };
    host.webview.html = this.buildHtml(host.webview, mode);
    this.views.set(host, mode);
    host.onDidDispose(() => {
      this.views.delete(host);
      if (this.panel === host) this.panel = null;
    });
    host.webview.onDidReceiveMessage((msg) => this.handleMessage(msg));
  }

  makeProvider() {
    return {
      resolveWebviewView: (view) => this.attachWebview(view, 'sidebar'),
    };
  }

  openDashboard(targetTab = '', focusId = '') {
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.One);
      if (targetTab) {
        this.panel.webview.postMessage({ type: 'navigate', tab: targetTab, id: focusId });
      }
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      'extPulse.dashboard',
      'ExtPulse — Analytics Dashboard',
      vscode.ViewColumn.One,
      { enableScripts: true, retainContextWhenHidden: true },
    );
    panel.iconPath = vscode.Uri.joinPath(this.context.extensionUri, 'media', 'icon.png');
    this.panel = panel;
    this.attachWebview(panel, 'full');
    if (targetTab) {
      setTimeout(() => {
        if (this.panel === panel) panel.webview.postMessage({ type: 'navigate', tab: targetTab, id: focusId });
      }, 200);
    }
  }

  async handleMessage(msg) {
    if (!msg) return;
    if (msg.type === 'ready') {
      if (msg.scope) this.scope = msg.scope;
      if (typeof msg.range === 'number') this.range = msg.range;
      await this.initTokenState();
      this.broadcast();
      if (this.items.length > 0 && !this.lastUpdated) {
        this.refreshAll(true);
      }
    } else if (msg.type === 'setViewPrefs') {
      if (msg.scope) this.scope = msg.scope;
      if (typeof msg.range === 'number') this.range = msg.range;
      this.broadcast();
    } else if (msg.type === 'openUrl' && typeof msg.url === 'string' && /^https:\/\//i.test(msg.url)) {
      vscode.env.openExternal(vscode.Uri.parse(msg.url));
    } else if (msg.type === 'removeItem' && msg.id) {
      this.items = this.items.filter((i) => i.id !== msg.id);
      delete this.cache[msg.id];
      await this.context.globalState.update(STATE_ITEMS, this.items);
      await this.context.globalState.update(STATE_CACHE, this.cache);
      this.broadcast();
    } else if (msg.type === 'toggleWatchlist' && msg.id) {
      const target = this.items.find((i) => i.id === msg.id);
      if (target) {
        target.watchlist = !target.watchlist;
        await this.context.globalState.update(STATE_ITEMS, this.items);
        this.broadcast();
      }
    } else if (msg.type === 'openDetail' && msg.id) {
      this.openDashboard(msg.tab || 'extensions', msg.id);
    } else if (msg.type === 'action') {
      switch (msg.action) {
        case 'refresh': return this.refreshAll(false);
        case 'add': return this.promptAddItem();
        case 'discover': return this.promptDiscoverPublisher();
        case 'detect': return this.detectWorkspaceProjects();
        case 'openFull': return this.openDashboard();
        case 'setToken': return this.setGitHubToken();
        case 'tokenGuide': return this.openGitHubTokenGuide();
        case 'copyBadges': return this.copyBadges();
        case 'generateTracker': return this.generateTrackerToWorkspace();
        case 'exportJson': return this.exportJson();
        case 'exportCsv': return this.exportCsv();
        case 'exportHtml': return this.exportHtml();
        case 'importHistory': return this.importHistory();
        case 'dismissAlerts':
          this.alerts = [];
          await this.context.globalState.update(STATE_ALERTS, this.alerts);
          this.broadcast();
          return;
      }
    }
  }

  async addParsedItem(parsed, silent = false) {
    if (!parsed) return false;
    if (this.items.some((i) => i.id === parsed.id)) {
      if (!silent) vscode.window.showInformationMessage(`ExtPulse: Already tracking ${parsed.id}`);
      return false;
    }
    this.items.push(parsed);
    await this.context.globalState.update(STATE_ITEMS, this.items);
    this.broadcast();
    if (!silent) await this.refreshAll(false);
    return true;
  }

  async promptAddItem() {
    const raw = await vscode.window.showInputBox({
      title: 'ExtPulse: Add Extension, Repo, or Package',
      prompt: 'Enter publisher.ext, Marketplace/Open VSX URL, owner/repo, GitHub URL, npm:pkg, or pypi:pkg',
      placeHolder: 'e.g. abofficial.pixel-studio  |  AbhiChokshi/mcp-pinlock  |  npm:yaml',
    });
    if (!raw) return;
    const parsed = parseTrackedInput(raw);
    if (!parsed) {
      vscode.window.showWarningMessage('ExtPulse: Could not parse that identifier. Try publisher.name, owner/repo, npm:pkg, or pypi:pkg.');
      return;
    }
    const watch = await vscode.window.showQuickPick(
      [
        { label: 'Track as My Project', description: 'Included in main KPI totals & badges', watchlist: false },
        { label: 'Add to Watchlist', description: 'Benchmark separately without mixing into totals', watchlist: true },
      ],
      { placeHolder: `Where should ${parsed.id} be tracked?` },
    );
    if (!watch) return;
    parsed.watchlist = watch.watchlist;
    await this.addParsedItem(parsed);
  }

  async promptDiscoverPublisher() {
    const pub = await vscode.window.showInputBox({
      title: 'ExtPulse: Auto-Discover Publisher / Namespace',
      prompt: 'Searches both VS Code Marketplace and Open VSX Registry for all published extensions',
      placeHolder: 'e.g. abofficial',
    });
    if (!pub) return;
    const clean = pub.trim();
    const [msList, ovList] = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Discovering extensions for ${clean}…` },
      () => Promise.all([discoverMarketplacePublisher(clean), discoverOpenVsxNamespace(clean)]),
    );
    const merged = new Map();
    for (const e of msList) {
      merged.set(e.id.toLowerCase(), {
        id: e.id.toLowerCase(),
        kind: 'extension',
        extensionId: e.id,
        label: e.displayName || e.name,
        repo: e.repo || '',
        watchlist: false,
      });
    }
    for (const o of ovList) {
      if (!merged.has(o.id)) merged.set(o.id, o);
    }
    if (!merged.size) {
      vscode.window.showInformationMessage(`ExtPulse: No public extensions found for "${clean}".`);
      return;
    }
    const picks = [...merged.values()].map((item) => ({
      label: item.label,
      description: item.extensionId,
      detail: this.items.some((x) => x.id === item.id) ? 'Already tracked' : 'Ready to track',
      picked: !this.items.some((x) => x.id === item.id),
      item,
    }));
    const selected = await vscode.window.showQuickPick(picks, {
      canPickMany: true,
      placeHolder: `Found ${picks.length} extension(s) for ${clean} — select to track`,
    });
    if (!selected || !selected.length) return;
    for (const s of selected) {
      await this.addParsedItem(s.item, true);
    }
    await this.refreshAll(false);
    vscode.window.showInformationMessage(`ExtPulse: Tracking ${selected.length} extension(s) from ${clean}.`);
  }

  async detectWorkspaceProjects() {
    const files = await vscode.workspace.findFiles('**/package.json', '**/node_modules/**', 20);
    const found = new Map();
    for (const uri of files) {
      try {
        const pkg = JSON.parse(fs.readFileSync(uri.fsPath, 'utf8'));
        const repoRaw = typeof pkg.repository === 'string' ? pkg.repository : (pkg.repository && pkg.repository.url) || '';
        const repo = parseGitHubRepoUrl(repoRaw);
        if (pkg.publisher && pkg.name && pkg.engines && pkg.engines.vscode) {
          const extId = `${pkg.publisher}.${pkg.name}`;
          found.set(extId.toLowerCase(), {
            id: extId.toLowerCase(),
            kind: 'extension',
            extensionId: extId,
            label: pkg.displayName || pkg.name,
            repo,
            watchlist: false,
          });
        } else if (pkg.name && !pkg.private) {
          const id = `npm:${pkg.name}`;
          found.set(id, { id, kind: 'npm', packageName: pkg.name, label: pkg.name, repo, watchlist: false });
        } else if (repo) {
          const id = `gh:${repo.toLowerCase()}`;
          found.set(id, { id, kind: 'github', repo, label: repo.split('/')[1], watchlist: false });
        }
      } catch {}
    }
    if (!found.size) {
      vscode.window.showInformationMessage('ExtPulse: No extensions, public npm packages, or GitHub repos detected in this workspace.');
      return;
    }
    const picks = await vscode.window.showQuickPick(
      [...found.values()].map((item) => ({
        label: item.label,
        description: item.id,
        detail: item.repo ? `Repo: ${item.repo}` : '',
        picked: !this.items.some((x) => x.id === item.id),
        item,
      })),
      { canPickMany: true, placeHolder: `Detected ${found.size} project(s) in workspace` },
    );
    if (!picks || !picks.length) return;
    for (const p of picks) await this.addParsedItem(p.item, true);
    await this.refreshAll(false);
  }

  async refreshAll(silent = false) {
    if (this.busy) return;
    if (!this.items.length) {
      this.broadcast();
      return;
    }
    this.busy = true;
    this.broadcast();
    try {
      const token = (await this.context.secrets.get(SECRET_GH_TOKEN_KEY)) || '';
      this.hasToken = Boolean(token);
      const prevSnap = this.history.length ? this.history[this.history.length - 1].items : null;

      const results = await Promise.all(this.items.map((item) => collectItemMetrics(item, token)));
      for (const r of results) {
        this.cache[r.id] = r;
        const idx = this.items.findIndex((i) => i.id === r.id);
        if (idx >= 0) {
          if (r.repoSlug && !this.items[idx].repo) this.items[idx].repo = r.repoSlug;
          if (r.label && r.label !== this.items[idx].label) this.items[idx].label = r.label;
        }
      }
      const cfg = this.getConfig();
      this.history = recordSnapshot(this.history, results, cfg.historyDays, Date.now());
      this.intraday = recordIntradaySnapshot(this.intraday, results, 48, Date.now());
      this.lastUpdated = new Date().toISOString();

      const newAlerts = detectAlerts(prevSnap, results);
      if (newAlerts.length) {
        this.alerts = [...newAlerts, ...this.alerts].slice(0, 12);
        if (cfg.milestoneAlerts && !silent) {
          vscode.window.showInformationMessage(`ExtPulse: ${newAlerts[0].message}`);
        }
      }

      await Promise.all([
        this.context.globalState.update(STATE_ITEMS, this.items),
        this.context.globalState.update(STATE_CACHE, this.cache),
        this.context.globalState.update(STATE_HISTORY, this.history),
        this.context.globalState.update(STATE_INTRADAY, this.intraday),
        this.context.globalState.update(STATE_LAST_UPDATED, this.lastUpdated),
        this.context.globalState.update(STATE_ALERTS, this.alerts),
      ]);
      if (!silent) vscode.window.setStatusBarMessage(`ExtPulse: Refreshed ${results.length} item(s)`, 3000);
    } finally {
      this.busy = false;
      this.broadcast();
    }
  }

  async copyBadges() {
    const md = buildBadgesMarkdown(this.enrichMetrics());
    await vscode.env.clipboard.writeText(md);
    vscode.window.showInformationMessage('ExtPulse: Copied README Shields.io badges Markdown to clipboard!');
  }

  async generateTrackerToWorkspace() {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders || !folders.length) {
      vscode.window.showWarningMessage('ExtPulse: Open a folder first to write the GitHub Actions tracker files.');
      return;
    }
    const targetFolder = folders.length === 1
      ? folders[0]
      : (await vscode.window.showWorkspaceFolderPick({ placeHolder: 'Select folder for ExtPulse GitHub Actions tracker' }));
    if (!targetFolder) return;
    const files = buildTrackerFiles(this.enrichMetrics());
    for (const [relPath, content] of Object.entries(files)) {
      const fullPath = path.join(targetFolder.uri.fsPath, relPath);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, content, 'utf8');
    }
    const doc = await vscode.workspace.openTextDocument(path.join(targetFolder.uri.fsPath, '.github/workflows/extpulse-track.yml'));
    await vscode.window.showTextDocument(doc);
    vscode.window.showInformationMessage('ExtPulse: Wrote extpulse.config.json, scripts/extpulse-track.mjs, and .github/workflows/extpulse-track.yml!');
  }

  async exportJson() {
    const uri = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file('extpulse-history.json'), filters: { JSON: ['json'] } });
    if (!uri) return;
    fs.writeFileSync(uri.fsPath, JSON.stringify({ items: this.items, history: this.history, exportedAt: new Date().toISOString() }, null, 2) + '\n', 'utf8');
    vscode.window.showInformationMessage(`ExtPulse: Exported JSON to ${path.basename(uri.fsPath)}`);
  }

  async exportCsv() {
    const uri = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file('extpulse-stats.csv'), filters: { CSV: ['csv'] } });
    if (!uri) return;
    fs.writeFileSync(uri.fsPath, buildCsv(this.enrichMetrics()), 'utf8');
    vscode.window.showInformationMessage(`ExtPulse: Exported CSV to ${path.basename(uri.fsPath)}`);
  }

  async exportHtml() {
    const uri = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file('extpulse-report.html'), filters: { HTML: ['html'] } });
    if (!uri) return;
    fs.writeFileSync(uri.fsPath, buildStandaloneHtmlReport(this.buildPayload()), 'utf8');
    vscode.window.showInformationMessage(`ExtPulse: Exported offline HTML report to ${path.basename(uri.fsPath)}`);
  }

  async exportReportPicker() {
    const picked = await vscode.window.showQuickPick([
      { label: 'Export JSON History', description: 'Portable items + daily snapshot archive', id: 'json' },
      { label: 'Export CSV Spreadsheet', description: 'Flat metrics table for Excel / Sheets', id: 'csv' },
      { label: 'Export Standalone HTML Report', description: 'Offline dark-mode shareable snapshot', id: 'html' },
    ], { placeHolder: 'Choose export format' });
    if (!picked) return;
    if (picked.id === 'json') return this.exportJson();
    if (picked.id === 'csv') return this.exportCsv();
    if (picked.id === 'html') return this.exportHtml();
  }

  async importHistory() {
    const uris = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { JSON: ['json'] } });
    if (!uris || !uris[0]) return;
    try {
      const data = JSON.parse(fs.readFileSync(uris[0].fsPath, 'utf8'));
      let imported = 0;
      if (Array.isArray(data.items)) {
        for (const it of data.items) {
          if (it && it.id && !this.items.some((x) => x.id === it.id)) {
            this.items.push(it);
            imported++;
          }
        }
      }
      if (Array.isArray(data.history)) {
        const byDay = new Map(this.history.map((h) => [h.day, h]));
        for (const h of data.history) {
          if (h && h.day && h.items) byDay.set(h.day, h);
        }
        this.history = [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
      }
      await this.context.globalState.update(STATE_ITEMS, this.items);
      await this.context.globalState.update(STATE_HISTORY, this.history);
      this.broadcast();
      vscode.window.showInformationMessage(`ExtPulse: Imported history (${imported} new items, ${this.history.length} total days).`);
    } catch (err) {
      vscode.window.showErrorMessage(`ExtPulse: Failed to import JSON (${String(err.message || err)})`);
    }
  }

  async openGitHubTokenGuide() {
    const md = [
      '# ExtPulse — Create a Read-Only GitHub Token',
      '',
      'Without a token, GitHub allows **60 anonymous API requests/hour** per IP (which hides Release downloads, CI status, and 14-day traffic once exhausted).',
      '',
      'A read-only token raises your limit to **5,000/hour** and unlocks **14-day Views, Unique Visitors, Clones, and Unique Cloners**.',
      '',
      '## Step-by-Step (Fine-Grained Token — Least Privilege)',
      '',
      '1. Open [github.com/settings/personal-access-tokens/new](https://github.com/settings/personal-access-tokens/new)',
      '2. Set **Token name** to `ExtPulse Read-Only` and choose an expiration.',
      '3. Under **Repository access**, select **All repositories** *(or **Only select repositories** and pick the repos you track)*.',
      '   > **Important:** Do **not** leave **Public repositories** selected — GitHub hides the Repository permissions section in that mode.',
      '4. Under **Repository permissions**, set:',
      '   - **Administration:** `Read-only` *(required for 14-day traffic views & clones)*',
      '   - **Actions:** `Read-only` *(required for latest CI status)*',
      '   - **Metadata:** `Read-only` *(selected automatically)*',
      '   - Leave all **Account permissions** empty.',
      '5. Click **Generate token** and copy the token (`github_pat_...`).',
      '6. Run **`ExtPulse: Set Optional GitHub Token (Keychain)`** (or click **Set Token**), paste it, and hit **Enter**.',
      '7. Click **Refresh** (`↻`) to restore Release downloads, CI status, and **100/100 Health**.',
      '',
      '## Security',
      '- Stored strictly in **VS Code `SecretStorage` (your OS Keychain)** — never written to `settings.json`, logs, or the webview.',
      '- You can delete it anytime via **`ExtPulse: Remove Stored GitHub Token`**.',
      '',
    ].join('\n');
    const doc = await vscode.workspace.openTextDocument({ content: md, language: 'markdown' });
    await vscode.window.showTextDocument(doc, { preview: false });
  }

  async setGitHubToken() {
    const choice = await vscode.window.showQuickPick([
      {
        label: '$(link-external) Open GitHub & Show Steps',
        description: 'Recommended — opens github.com/settings/personal-access-tokens/new + setup guide',
        id: 'open',
      },
      {
        label: '$(key) Paste Existing Token',
        description: 'Already copied a fine-grained or classic read-only token',
        id: 'paste',
      },
      {
        label: '$(book) Read Step-by-Step Guide',
        description: 'Shows exact least-privilege permissions (no browser opened)',
        id: 'guide',
      },
    ], {
      title: 'ExtPulse: Optional GitHub Token (OS Keychain)',
      placeHolder: 'Raises limit 60/hr → 5,000/hr & unlocks 14-day Views/Clones',
    });
    if (!choice) return;
    if (choice.id === 'guide') {
      await this.openGitHubTokenGuide();
      return;
    }
    if (choice.id === 'open') {
      await this.openGitHubTokenGuide();
      vscode.env.openExternal(vscode.Uri.parse('https://github.com/settings/personal-access-tokens/new'));
    }
    const tok = await vscode.window.showInputBox({
      title: 'ExtPulse: Paste Read-Only GitHub Token',
      prompt: 'Fine-grained: select All/Only select repos → Administration: Read, Actions: Read. Stored safely in OS Keychain (SecretStorage).',
      placeHolder: 'github_pat_... (press Enter to save, Escape to cancel)',
      password: true,
    });
    if (!tok) return;
    await this.context.secrets.store(SECRET_GH_TOKEN_KEY, tok.trim());
    this.hasToken = true;
    this.broadcast();
    vscode.window.showInformationMessage('ExtPulse: GitHub token saved securely in OS Keychain. Refreshing now…');
    await this.refreshAll(false);
  }

  async clearGitHubToken() {
    await this.context.secrets.delete(SECRET_GH_TOKEN_KEY);
    this.hasToken = false;
    this.broadcast();
    vscode.window.showInformationMessage('ExtPulse: Removed stored GitHub token.');
  }

  dispose() {
    if (this.timer) clearInterval(this.timer);
  }
}

function activate(context) {
  const ctrl = new ExtPulseController(context);
  const provider = ctrl.makeProvider();
  ctrl.initTokenState().then(() => ctrl.updateStatusBar());
  ctrl.scheduleAutoRefresh();

  const posMap = {
    activitybar: 'extPulse.sidebarView.focus',
    explorer: 'extPulse.explorerView.focus',
    scm: 'extPulse.scmView.focus',
    panel: 'extPulse.panelView.focus',
  };

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('extPulse.sidebarView', provider),
    vscode.window.registerWebviewViewProvider('extPulse.explorerView', provider),
    vscode.window.registerWebviewViewProvider('extPulse.scmView', provider),
    vscode.window.registerWebviewViewProvider('extPulse.panelView', provider),
    vscode.commands.registerCommand('extPulse.openDashboard', () => ctrl.openDashboard()),
    vscode.commands.registerCommand('extPulse.refresh', () => ctrl.refreshAll(false)),
    vscode.commands.registerCommand('extPulse.addItem', () => ctrl.promptAddItem()),
    vscode.commands.registerCommand('extPulse.discoverPublisher', () => ctrl.promptDiscoverPublisher()),
    vscode.commands.registerCommand('extPulse.detectWorkspace', () => ctrl.detectWorkspaceProjects()),
    vscode.commands.registerCommand('extPulse.generateTracker', () => ctrl.generateTrackerToWorkspace()),
    vscode.commands.registerCommand('extPulse.copyBadges', () => ctrl.copyBadges()),
    vscode.commands.registerCommand('extPulse.exportReport', () => ctrl.exportReportPicker()),
    vscode.commands.registerCommand('extPulse.importHistory', () => ctrl.importHistory()),
    vscode.commands.registerCommand('extPulse.setGitHubToken', () => ctrl.setGitHubToken()),
    vscode.commands.registerCommand('extPulse.clearGitHubToken', () => ctrl.clearGitHubToken()),
    vscode.commands.registerCommand('extPulse.sponsor', () => vscode.env.openExternal(vscode.Uri.parse(SPONSOR_URL))),
    vscode.commands.registerCommand('extPulse.movePosition', async () => {
      const current = ctrl.getConfig().position;
      const picked = await vscode.window.showQuickPick([
        { label: 'Activity Bar Tab', description: 'Dedicated ExtPulse icon on left sidebar (default)', id: 'activitybar' },
        { label: 'Explorer Sidebar', description: 'Alongside files & other views', id: 'explorer' },
        { label: 'Source Control', description: 'Inside the Git/SCM sidebar', id: 'scm' },
        { label: 'Bottom Panel', description: 'Next to Terminal, Output & Problems', id: 'panel' },
        { label: 'Open Full Dashboard Tab', description: 'Full-width analytics cockpit', id: 'tab' },
      ], { placeHolder: `Move ExtPulse (currently: ${current})` });
      if (!picked) return;
      if (picked.id === 'tab') { ctrl.openDashboard(); return; }
      await vscode.workspace.getConfiguration('extPulse').update('position', picked.id, vscode.ConfigurationTarget.Global);
      setTimeout(() => vscode.commands.executeCommand(posMap[picked.id]), 150);
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('extPulse')) {
        ctrl.scheduleAutoRefresh();
        ctrl.updateStatusBar();
      }
    }),
    { dispose: () => ctrl.dispose() },
  );
}

module.exports = { activate, deactivate: () => {} };
