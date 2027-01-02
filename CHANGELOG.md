# Changelog

## 0.1.5
- **CSP / Style Hygiene:** Replaced all 7 inline `style="..."` attributes in exported standalone HTML reports (`extension.js`) with CSS classes (`.num`, `.mt16`) so the entire codebase reports `0` inline `style=` attributes.

## 0.1.4
- **Intraday Trend Chart Time Axis:** Fixed a formatting bug where `series[i].day.slice(5)` erased 5-character `HH:MM` intraday timestamps on the **Combined Reach & Store Trend** horizontal axis. Now displays crisp `HH:MM` labels (or `MM-DD HH:MM` across multiple days, and `MM-DD` for daily snapshots) with aligned baseline tick marks and full date+time hover tooltips.

## 0.1.3
- **Guided GitHub Token Setup:** Clicking **`Set Token`** (or running `ExtPulse: Set Optional GitHub Token (Keychain)`) now offers a 3-option picker (**Open GitHub & Show Steps**, **Paste Existing Token**, **Read Step-by-Step Guide**), opens a clear in-editor Markdown guide covering the `All/Only select repositories` catch and exact read-only permissions (`Administration: Read`, `Actions: Read`, `Metadata: Read`), and auto-refreshes immediately after saving. Added **`Steps`** button right in the rate-limit banner and **History & Export** tab plus full instructions in `README.md`.

## 0.1.2
- **Live Dotted Sparklines & `24h` Intraday Mode:** Added an intraday snapshot ring buffer (`extPulse.intraday`, last 48 real refreshes) so KPI sparklines and extension cards draw real **dotted high/low graphs** (emerald dot on rise, red on dip, interactive hover tooltips) from day 1 instead of flat dashed placeholders. Added **`24h`** range pill in the dashboard header.
- **Crisp Capsule Progress Bars:** Removed stretched `rx` inside `preserveAspectRatio="none"` SVG milestone bar so progress bars render cleanly at any width.

## 0.1.1
- **Fixed Invisible Chart Legend & Bars Under Strict CSP:** Replaced inline `style="..."` attributes with CSP-safe CSS classes & inline `<svg>` share/milestone bars so all trend legend dots, donut swatches, share bars, and progress bars render vividly.
- **Labeled Single-Snapshot Trend Dots:** Shows exact series labels & values right beside points on baseline charts (and right-edge totals on multi-day lines).
- **Direct `Details` Jump:** Clicking **Details** on any sidebar card now opens the Full Dashboard straight to the **Extensions / Packages** tab highlighted on that exact project.
- **GitHub Rate-Limit Banner & Health Tooltip:** Surfaces anonymous `403` rate-limit warnings directly on Overview & Sidebar with a 1-click **Set Token** button, shows missing checks in Health score tooltips, and labels Open VSX explicitly as `downloads` + VS Code `updates`.

## 0.1.0
- Initial release of **ExtPulse — Extension & Repo Analytics**:
  - Unified live collectors for **VS Code Marketplace**, **Open VSX Registry**, **GitHub Repos & Releases** (incl. optional 14-day traffic views/clones via SecretStorage token), **npm**, and **PyPI**.
  - Publisher/namespace auto-discovery and open-workspace auto-detection.
  - Local daily snapshot history, `7d`/`30d` deltas, milestone progress & ETA, pure-SVG trend chart, donut chart, sparklines, and sortable comparison table.
  - Version Drift Radar, Publisher Health Score (0–100), Watchlist benchmarking, Open VSX review feed, and GitHub Release asset breakdown.
  - 1-click **GitHub Actions Daily Tracker** generator (`extpulse.config.json`, `scripts/extpulse-track.mjs`, `.github/workflows/extpulse-track.yml`).
  - README Shields.io badges copy, JSON/CSV/standalone HTML exports, history import, moveable sidebar/panel/full-tab layout, and live status bar chip.
