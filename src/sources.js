'use strict';

const DEFAULT_TIMEOUT_MS = 12000;
const USER_AGENT = 'ExtPulse-VSCode-Extension/0.1.0';

function parseGitHubRepoUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const cleaned = raw.trim().replace(/^git\+/, '').replace(/\.git$/i, '').replace(/\/+$/, '');
  const m = cleaned.match(/github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(?:$|[/?#])/i);
  if (!m) return '';
  const owner = m[1];
  const repo = m[2];
  if (!owner || !repo || repo === 'issues' || repo === 'pulls') return '';
  return `${owner}/${repo}`;
}

function parseTrackedInput(rawInput, defaultKind = 'extension') {
  const input = String(rawInput || '').trim();
  if (!input) return null;

  // Marketplace URL
  const msMatch = input.match(/[?&]itemName=([A-Za-z0-9_.-]+)\.([A-Za-z0-9_.-]+)/i);
  if (msMatch) {
    const extId = `${msMatch[1]}.${msMatch[2]}`;
    return { id: extId.toLowerCase(), kind: 'extension', extensionId: extId, label: msMatch[2] };
  }

  // Open VSX URL
  const ovMatch = input.match(/open-vsx\.org\/extension\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/i);
  if (ovMatch) {
    const extId = `${ovMatch[1]}.${ovMatch[2]}`;
    return { id: extId.toLowerCase(), kind: 'extension', extensionId: extId, label: ovMatch[2] };
  }

  // Explicit npm: / pypi: prefixes
  if (/^npm:/i.test(input)) {
    const pkg = input.slice(4).trim();
    if (!pkg || !/^(@[A-Za-z0-9._-]+\/)?[A-Za-z0-9._-]+$/.test(pkg)) return null;
    return { id: `npm:${pkg}`, kind: 'npm', packageName: pkg, label: pkg };
  }
  if (/^pypi:/i.test(input)) {
    const pkg = input.slice(5).trim();
    if (!pkg || !/^[A-Za-z0-9._-]+$/.test(pkg)) return null;
    return { id: `pypi:${pkg.toLowerCase()}`, kind: 'pypi', packageName: pkg, label: pkg };
  }

  // GitHub URL or owner/repo
  const ghRepo = parseGitHubRepoUrl(input) || (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(input) && !input.startsWith('@') ? input : '');
  if (ghRepo) {
    return { id: `gh:${ghRepo.toLowerCase()}`, kind: 'github', repo: ghRepo, label: ghRepo.split('/')[1] };
  }

  // Extension ID publisher.name
  if (/^[A-Za-z0-9_-]+\.[A-Za-z0-9_.-]+$/.test(input)) {
    return { id: input.toLowerCase(), kind: 'extension', extensionId: input, label: input.split('.').slice(1).join('.') };
  }

  // Fallback by explicit kind
  if (defaultKind === 'npm' && /^(@[A-Za-z0-9._-]+\/)?[A-Za-z0-9._-]+$/.test(input)) {
    return { id: `npm:${input}`, kind: 'npm', packageName: input, label: input };
  }
  if (defaultKind === 'pypi' && /^[A-Za-z0-9._-]+$/.test(input)) {
    return { id: `pypi:${input.toLowerCase()}`, kind: 'pypi', packageName: input, label: input };
  }
  return null;
}

async function fetchJson(url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
        ...(options.headers || {}),
      },
    });
    if (!res.ok) {
      return { ok: false, status: res.status, data: null, error: `HTTP ${res.status}` };
    }
    const data = await res.json();
    return { ok: true, status: res.status, data, error: '' };
  } catch (err) {
    const msg = err && err.name === 'AbortError' ? 'Timeout' : String((err && err.message) || err || 'Network error');
    return { ok: false, status: 0, data: null, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

function statMap(list) {
  const map = {};
  for (const s of list || []) {
    if (s && s.statisticName) map[s.statisticName] = Number(s.value) || 0;
  }
  return map;
}

function findProperty(versionObj, key) {
  const props = (versionObj && versionObj.properties) || [];
  const hit = props.find((p) => p && p.key === key);
  return hit ? String(hit.value || '') : '';
}

function normalizeMarketplaceExt(ext) {
  if (!ext || !ext.publisher || !ext.extensionName) return null;
  const stats = statMap(ext.statistics);
  const latest = (ext.versions && ext.versions[0]) || {};
  const sourceUrl = findProperty(latest, 'Microsoft.VisualStudio.Services.Links.Source')
    || findProperty(latest, 'Microsoft.VisualStudio.Services.Links.Getstarted')
    || findProperty(latest, 'Microsoft.VisualStudio.Services.Links.GitHub');
  return {
    ok: true,
    id: `${ext.publisher.publisherName}.${ext.extensionName}`,
    publisher: ext.publisher.publisherName,
    publisherDisplayName: ext.publisher.displayName || ext.publisher.publisherName,
    name: ext.extensionName,
    displayName: ext.displayName || ext.extensionName,
    shortDescription: ext.shortDescription || '',
    version: latest.version || '',
    lastUpdated: ext.lastUpdated || latest.lastUpdated || '',
    publishedDate: ext.publishedDate || '',
    releaseDate: ext.releaseDate || '',
    installs: Math.round(stats.install || 0),
    downloads: Math.round(stats.downloadCount || 0),
    updates: Math.round(stats.updateCount || 0),
    onpremDownloads: Math.round(stats.onpremDownloads || 0),
    averageRating: Number((stats.averagerating || 0).toFixed(2)),
    weightedRating: Number((stats.weightedRating || 0).toFixed(2)),
    ratingCount: Math.round(stats.ratingcount || 0),
    trendingDaily: Number((stats.trendingdaily || 0).toFixed(2)),
    trendingWeekly: Number((stats.trendingweekly || 0).toFixed(2)),
    trendingMonthly: Number((stats.trendingmonthly || 0).toFixed(2)),
    versionsCount: (ext.versions || []).length,
    repo: parseGitHubRepoUrl(sourceUrl),
    url: `https://marketplace.visualstudio.com/items?itemName=${encodeURIComponent(ext.publisher.publisherName + '.' + ext.extensionName)}`,
    isVerifiedPublisher: Boolean(ext.publisher.isDomainVerified),
  };
}

async function fetchMarketplaceExtension(extensionId) {
  const url = 'https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery';
  const body = {
    filters: [{ criteria: [{ filterType: 7, value: extensionId }] }],
    flags: 914,
  };
  const res = await fetchJson(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json;api-version=3.0-preview.1',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) return { ok: false, status: res.status, error: res.error };
  const ext = res.data && res.data.results && res.data.results[0] && res.data.results[0].extensions && res.data.results[0].extensions[0];
  if (!ext) return { ok: false, status: 404, error: 'Not published' };
  return normalizeMarketplaceExt(ext);
}

async function discoverMarketplacePublisher(publisher) {
  const pub = String(publisher || '').trim();
  if (!pub) return [];
  const url = 'https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery';
  const body = {
    filters: [{
      criteria: [
        { filterType: 8, value: 'Microsoft.VisualStudio.Code' },
        { filterType: 10, value: pub },
      ],
      pageSize: 50,
    }],
    flags: 914,
  };
  const res = await fetchJson(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json;api-version=3.0-preview.1',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) return [];
  const list = (res.data && res.data.results && res.data.results[0] && res.data.results[0].extensions) || [];
  return list
    .filter((e) => e && e.publisher && e.publisher.publisherName.toLowerCase() === pub.toLowerCase())
    .map(normalizeMarketplaceExt)
    .filter(Boolean);
}

async function fetchOpenVsxExtension(extensionId) {
  const dot = extensionId.indexOf('.');
  if (dot <= 0) return { ok: false, status: 400, error: 'Invalid ID' };
  const ns = extensionId.slice(0, dot);
  const name = extensionId.slice(dot + 1);
  const [metaRes, revRes] = await Promise.all([
    fetchJson(`https://open-vsx.org/api/${encodeURIComponent(ns)}/${encodeURIComponent(name)}`),
    fetchJson(`https://open-vsx.org/api/${encodeURIComponent(ns)}/${encodeURIComponent(name)}/reviews`),
  ]);
  if (!metaRes.ok) return { ok: false, status: metaRes.status, error: metaRes.status === 404 ? 'Not published' : metaRes.error };
  const d = metaRes.data || {};
  const reviews = (revRes.ok && Array.isArray(revRes.data && revRes.data.reviews))
    ? revRes.data.reviews.slice(0, 8).map((r) => ({
        user: (r.user && (r.user.loginName || r.user.fullName)) || 'Anonymous',
        rating: Number(r.rating) || 0,
        title: String(r.title || ''),
        comment: String(r.comment || '').slice(0, 400),
        timestamp: r.timestamp || '',
      }))
    : [];
  const allVersions = d.allVersions ? Object.keys(d.allVersions).filter((k) => k !== 'latest' && k !== 'pre-release') : [];
  return {
    ok: true,
    id: `${d.namespace}.${d.name}`,
    namespace: d.namespace,
    name: d.name,
    displayName: d.displayName || d.name,
    description: d.description || '',
    version: d.version || '',
    timestamp: d.timestamp || '',
    downloads: Number(d.downloadCount) || 0,
    reviewCount: Number(d.reviewCount) || 0,
    averageRating: Number.isFinite(Number(d.averageRating)) ? Number(Number(d.averageRating).toFixed(2)) : 0,
    verified: Boolean(d.verified),
    deprecated: Boolean(d.deprecated),
    license: d.license || '',
    repo: parseGitHubRepoUrl(d.repository || ''),
    versionsCount: allVersions.length,
    reviews,
    url: `https://open-vsx.org/extension/${encodeURIComponent(d.namespace)}/${encodeURIComponent(d.name)}`,
  };
}

async function discoverOpenVsxNamespace(namespace) {
  const ns = String(namespace || '').trim();
  if (!ns) return [];
  const res = await fetchJson(`https://open-vsx.org/api/${encodeURIComponent(ns)}`);
  if (!res.ok || !res.data || !res.data.extensions) return [];
  const urls = Object.entries(res.data.extensions);
  return urls.map(([name]) => ({
    id: `${ns}.${name}`.toLowerCase(),
    extensionId: `${ns}.${name}`,
    kind: 'extension',
    label: name,
    verified: Boolean(res.data.verified),
  }));
}

async function fetchGitHubRepo(repoSlug, token = '') {
  const slug = parseGitHubRepoUrl(repoSlug) || repoSlug;
  if (!slug || !slug.includes('/')) return { ok: false, status: 400, error: 'Invalid repo' };
  const headers = { Accept: 'application/vnd.github+json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const [owner, repo] = slug.split('/');
  const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const [repoRes, relRes, runsRes] = await Promise.all([
    fetchJson(base, { headers }),
    fetchJson(`${base}/releases?per_page=15`, { headers }),
    fetchJson(`${base}/actions/runs?per_page=1`, { headers }),
  ]);

  if (!repoRes.ok) {
    return {
      ok: false,
      status: repoRes.status,
      error: repoRes.status === 403 ? 'Rate limited (add GitHub token in Keychain)' : repoRes.error,
    };
  }
  const r = repoRes.data || {};
  const releases = (relRes.ok && Array.isArray(relRes.data)) ? relRes.data : [];
  let releaseDownloads = 0;
  let vsixDownloads = 0;
  const parsedReleases = releases.map((rel) => {
    const assets = (rel.assets || []).map((a) => {
      const count = Number(a.download_count) || 0;
      releaseDownloads += count;
      if (/\.vsix$/i.test(a.name || '')) vsixDownloads += count;
      return {
        name: a.name || '',
        downloads: count,
        size: Number(a.size) || 0,
      };
    });
    return {
      tag: rel.tag_name || '',
      name: rel.name || rel.tag_name || '',
      publishedAt: rel.published_at || '',
      prerelease: Boolean(rel.prerelease),
      totalDownloads: assets.reduce((s, a) => s + a.downloads, 0),
      assets,
      url: rel.html_url || '',
    };
  });

  const latestRun = (runsRes.ok && runsRes.data && Array.isArray(runsRes.data.workflow_runs) && runsRes.data.workflow_runs[0]) || null;

  // Optional Traffic Views & Clones (requires push permission token)
  let traffic = null;
  if (token) {
    const [viewsRes, clonesRes] = await Promise.all([
      fetchJson(`${base}/traffic/views`, { headers }),
      fetchJson(`${base}/traffic/clones`, { headers }),
    ]);
    if (viewsRes.ok || clonesRes.ok) {
      traffic = {
        views: viewsRes.ok ? Number(viewsRes.data.count) || 0 : 0,
        uniqueViews: viewsRes.ok ? Number(viewsRes.data.uniques) || 0 : 0,
        clones: clonesRes.ok ? Number(clonesRes.data.count) || 0 : 0,
        uniqueClones: clonesRes.ok ? Number(clonesRes.data.uniques) || 0 : 0,
      };
    }
  }

  return {
    ok: true,
    fullName: r.full_name || slug,
    description: r.description || '',
    private: Boolean(r.private),
    stars: Number(r.stargazers_count) || 0,
    forks: Number(r.forks_count) || 0,
    watchers: Number(r.subscribers_count) || 0,
    openIssues: Number(r.open_issues_count) || 0,
    language: r.language || '',
    license: (r.license && r.license.spdx_id && r.license.spdx_id !== 'NOASSERTION') ? r.license.spdx_id : '',
    defaultBranch: r.default_branch || 'main',
    pushedAt: r.pushed_at || '',
    topics: Array.isArray(r.topics) ? r.topics : [],
    hasFunding: Boolean(r.has_sponsors_listing),
    latestTag: parsedReleases[0] ? parsedReleases[0].tag : '',
    releaseCount: parsedReleases.length,
    releaseDownloads,
    vsixDownloads,
    releases: parsedReleases.slice(0, 8),
    latestCi: latestRun ? {
      name: latestRun.name || 'CI',
      status: latestRun.status || '',
      conclusion: latestRun.conclusion || '',
      url: latestRun.html_url || '',
      updatedAt: latestRun.updated_at || '',
    } : null,
    traffic,
    url: r.html_url || `https://github.com/${slug}`,
  };
}

async function fetchNpmPackage(pkgName) {
  const enc = encodeURIComponent(pkgName);
  const [metaRes, dayRes, weekRes, monthRes] = await Promise.all([
    fetchJson(`https://registry.npmjs.org/${enc}`),
    fetchJson(`https://api.npmjs.org/downloads/point/last-day/${enc}`),
    fetchJson(`https://api.npmjs.org/downloads/point/last-week/${enc}`),
    fetchJson(`https://api.npmjs.org/downloads/point/last-month/${enc}`),
  ]);
  if (!metaRes.ok) return { ok: false, status: metaRes.status, error: metaRes.status === 404 ? 'Not on npm' : metaRes.error };
  const m = metaRes.data || {};
  const latest = (m['dist-tags'] && m['dist-tags'].latest) || '';
  const timeMap = m.time || {};
  const repoRaw = typeof m.repository === 'string' ? m.repository : (m.repository && m.repository.url) || '';
  return {
    ok: true,
    name: m.name || pkgName,
    description: m.description || '',
    version: latest,
    lastPublished: timeMap[latest] || timeMap.modified || '',
    downloadsDay: dayRes.ok ? Number(dayRes.data.downloads) || 0 : 0,
    downloadsWeek: weekRes.ok ? Number(weekRes.data.downloads) || 0 : 0,
    downloadsMonth: monthRes.ok ? Number(monthRes.data.downloads) || 0 : 0,
    repo: parseGitHubRepoUrl(repoRaw),
    license: typeof m.license === 'string' ? m.license : '',
    url: `https://www.npmjs.com/package/${encodeURIComponent(m.name || pkgName)}`,
  };
}

async function fetchPyPiPackage(pkgName) {
  const enc = encodeURIComponent(pkgName);
  const [metaRes, statsRes] = await Promise.all([
    fetchJson(`https://pypi.org/pypi/${enc}/json`),
    fetchJson(`https://pypistats.org/api/packages/${enc}/recent`),
  ]);
  if (!metaRes.ok) return { ok: false, status: metaRes.status, error: metaRes.status === 404 ? 'Not on PyPI' : metaRes.error };
  const info = (metaRes.data && metaRes.data.info) || {};
  const recent = (statsRes.ok && statsRes.data && statsRes.data.data) || {};
  const urls = Object.values(info.project_urls || {}).join(' ') + ' ' + (info.home_page || '');
  return {
    ok: true,
    name: info.name || pkgName,
    description: info.summary || '',
    version: info.version || '',
    downloadsDay: Number(recent.last_day) || 0,
    downloadsWeek: Number(recent.last_week) || 0,
    downloadsMonth: Number(recent.last_month) || 0,
    repo: parseGitHubRepoUrl(urls),
    license: info.license || '',
    url: `https://pypi.org/project/${encodeURIComponent(info.name || pkgName)}/`,
  };
}

async function collectItemMetrics(item, ghToken = '') {
  const result = {
    id: item.id,
    kind: item.kind || 'extension',
    label: item.label || item.extensionId || item.packageName || item.repo || item.id,
    watchlist: Boolean(item.watchlist),
    extensionId: item.extensionId || '',
    packageName: item.packageName || '',
    repoSlug: item.repo || '',
    fetchedAt: new Date().toISOString(),
    marketplace: null,
    openVsx: null,
    github: null,
    npm: null,
    pypi: null,
  };

  if (result.kind === 'extension' && item.extensionId) {
    const [ms, ov] = await Promise.all([
      fetchMarketplaceExtension(item.extensionId),
      fetchOpenVsxExtension(item.extensionId),
    ]);
    result.marketplace = ms;
    result.openVsx = ov;
    if (!result.repoSlug) {
      result.repoSlug = (ms && ms.ok && ms.repo) || (ov && ov.ok && ov.repo) || '';
    }
    if (result.label === item.extensionId.split('.').slice(1).join('.') || !item.label) {
      result.label = (ms && ms.ok && ms.displayName) || (ov && ov.ok && ov.displayName) || result.label;
    }
  } else if (result.kind === 'npm' && item.packageName) {
    const npm = await fetchNpmPackage(item.packageName);
    result.npm = npm;
    if (!result.repoSlug && npm.ok && npm.repo) result.repoSlug = npm.repo;
  } else if (result.kind === 'pypi' && item.packageName) {
    const pypi = await fetchPyPiPackage(item.packageName);
    result.pypi = pypi;
    if (!result.repoSlug && pypi.ok && pypi.repo) result.repoSlug = pypi.repo;
  }

  if (result.repoSlug) {
    result.github = await fetchGitHubRepo(result.repoSlug, ghToken);
  }
  return result;
}

module.exports = {
  parseGitHubRepoUrl,
  parseTrackedInput,
  fetchJson,
  fetchMarketplaceExtension,
  discoverMarketplacePublisher,
  fetchOpenVsxExtension,
  discoverOpenVsxNamespace,
  fetchGitHubRepo,
  fetchNpmPackage,
  fetchPyPiPackage,
  collectItemMetrics,
};
