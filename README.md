<div align="center">

# ExtPulse — Extension & Repo Analytics

**One unified, zero-dependency analytics cockpit for VS Code Marketplace, Open VSX Registry, GitHub Repos & Releases, npm, and PyPI — with local historical snapshots, version drift radar, publisher health score, README badge generator, and a 1-click daily GitHub Actions tracker.**

[![Version](https://img.shields.io/badge/version-0.1.3-38bdf8.svg)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](LICENSE)
[![Deps](https://img.shields.io/badge/deps-0-brightgreen.svg)](package.json)
[![IDEs](https://img.shields.io/badge/IDEs-VS%20Code%20%7C%20Antigravity%20%7C%20Cursor%20%7C%20Windsurf%20%7C%20Kiro-a78bfa.svg)](#install)
[![VS Code Marketplace](https://img.shields.io/visual-studio-marketplace/i/abofficial.extpulse?label=VS%20Code%20Marketplace&color=38bdf8)](https://marketplace.visualstudio.com/items?itemName=abofficial.extpulse)
[![Open VSX](https://img.shields.io/open-vsx/dt/abofficial/extpulse?label=Open%20VSX&color=a78bfa)](https://open-vsx.org/extension/abofficial/extpulse)
[![Sponsor](https://img.shields.io/badge/Sponsor-GitHub%20Sponsors-ea4aaa?logo=github)](https://github.com/sponsors/AbhiChokshi)

</div>

---


## Benchmarks

![ExtPulse Sandbox Benchmark Comparison](media/benchmark.png)

## Why ExtPulse?

Publisher stats are scattered across five different dashboards — VS Code Marketplace, Open VSX, GitHub Releases, npm, and PyPI — with no single view showing whether your versions are in sync or how your combined reach is actually growing.

**ExtPulse** puts everything into one fast, privacy-first cockpit inside your IDE:

- **Combined Reach (No Double-Counting):** Unified totals across VS Code Marketplace (`max(installs, downloads)`), Open VSX downloads, GitHub Release `.vsix`/asset downloads, and npm/PyPI monthly downloads.
- **Auto-Discover Publisher / Namespace:** Enter any publisher ID (e.g. `abofficial`) to discover all published extensions across **both** VS Code Marketplace and Open VSX in one click.
- **Track Anything:** Add extension IDs, Marketplace/Open VSX URLs, `owner/repo` GitHub URLs, `npm:package`, or `pypi:package` — or auto-detect projects from the open workspace.
- **Version Drift Radar:** Flags mismatches immediately (`VS Code v0.13.2 ≠ Open VSX v0.13.1`, unverified namespace, missing store listing, or unreleased GitHub tag).
- **Publisher Health Score (0–100):** Weighted checklist covering store availability, namespace verification, cross-store sync, public repo, OSI license, and latest CI status.
- **Local Historical Snapshots & Pure-SVG Charts:** Records daily snapshots in `context.globalState` (zero external servers), computes real `7d` / `30d` deltas, milestone ETAs (`50` → `1M`), multi-series trend lines, platform share donut, and sparklines.
- **Watchlist Benchmarking:** Pin competitor or peer extensions separately without mixing them into your own totals.
- **Open VSX Reviews & GitHub Release Assets:** View recent reviews, ratings, per-release `.vsix` asset downloads, and (with an optional Keychain-stored GitHub token) 14-day repo traffic views & clones.
- **1-Click GitHub Actions Daily Tracker:** Generates `extpulse.config.json`, `scripts/extpulse-track.mjs`, and `.github/workflows/extpulse-track.yml` right into any workspace to commit `stats/history.json` and `stats/LATEST.md` automatically every day.
- **Exports & Badges:** Copy Shields.io README badges Markdown, export JSON / CSV / offline standalone HTML report, and import history backups.
- **Moveable UI:** Dock in Activity Bar *(default)*, Explorer, Source Control, Bottom Panel, or expand into a full-width dashboard tab.

## Security & Privacy

- **0 runtime dependencies**, zero external analytics or CDN scripts.
- Optional GitHub token is stored strictly in **VS Code `SecretStorage` (OS Keychain)** — never in `settings.json`, never passed to the webview.
- Strict Content Security Policy (`default-src 'none'`, nonce'd scripts) and full HTML escaping on all remote API fields.

## Install

Search **`ExtPulse`** (or **`abofficial.extpulse`**) directly inside your IDE's **Extensions** tab (`Ctrl+Shift+X` / `Cmd+Shift+X`) — or install from the store:

- **VS Code:** [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=abofficial.extpulse)
- **Antigravity IDE, Cursor, Windsurf, Kiro & VSCodium:** [Open VSX Registry](https://open-vsx.org/extension/abofficial/extpulse)

Or build and install manually from source:

```bash
npm test          # runs unit & tracker generator tests
npm run package   # outputs extpulse-0.1.3.vsix (0 runtime deps)
```

Extensions → `...` → **Install from VSIX…** → `extpulse-0.1.3.vsix`.

## Optional: Read-Only GitHub Token (5,000/hr + Traffic Views/Clones)

GitHub limits anonymous requests to **60/hour** per IP. Adding a read-only fine-grained token raises it to **5,000/hour** and unlocks **14-day Views, Unique Visitors, Clones, and Unique Cloners**:

1. Open [github.com/settings/personal-access-tokens/new](https://github.com/settings/personal-access-tokens/new).
2. Name it `ExtPulse Read-Only` and choose an expiration.
3. Under **Repository access**, pick **All repositories** *(or **Only select repositories** — leaving **Public repositories** selected hides Repository permissions)*.
4. Under **Repository permissions**, set **Administration:** `Read-only`, **Actions:** `Read-only`, **Metadata:** `Read-only` *(leave Account permissions empty)*.
5. Generate, copy, click **`Set Token`** in ExtPulse (or run **`ExtPulse: Set Optional GitHub Token (Keychain)`**), paste, and press **Enter**.

Stored strictly in **VS Code `SecretStorage` (OS Keychain)** — never written to `settings.json` or sent to the webview.

## Support

ExtPulse is free and open source. If it saves you time tracking your releases, optional support helps keep it maintained:

[![Sponsor on GitHub](https://img.shields.io/badge/Sponsor-GitHub%20Sponsors-ea4aaa?logo=github)](https://github.com/sponsors/AbhiChokshi)

## License

MIT © 2026 Abhi Chokshi
