# 09 — Visual identity and design system

## Design direction

Professional engineering workbench: calm neutral surfaces, indigo accent, compact information density, readable code and restrained motion. Prefer hierarchy through type, spacing and borders. Avoid excessive gradients, glass effects, giant hero headings, nested cards and color-only distinctions. Brand mark concept: two connected state nodes with a forward edge, rendered as original simple vector; do not borrow competitor marks. Name is provisional pending trademark/package checks.

## Typography: Medeo

Source: https://github.com/DNFDEVS/medeo-font (README and OFL.txt inspected on 2026-12-01). Release v1.1.0, package `medeo-font@1.1.0`. Sans variable weight 100–900 and optical size 14–32; Mono variable weight 100–900. Latin and Cyrillic supported by upstream. Use unmodified upstream WOFF2 assets from a pinned release, keep exact upstream copyright notice and OFL. No CDN and no font binaries in this blueprint. Verify asset filenames and declared family names before integrating; use locally bundled fonts, `font-display: swap`, fallback system-ui and ui-monospace. Do not require Nerd Font icon variants. Medeo Pixel only optional for a future brand detail; Serif not needed for core UI.

| Role | Family | Size / line-height | Weight |
|---|---|---|---|
| Workspace/page title | Medeo Sans (optical sizing auto) | 24/30 px | 650 |
| Section heading | Sans | 18/24 | 600 |
| Panel title | Sans | 14/20 | 600 |
| Body | Sans | 14/21 | 400 |
| Dense table | Sans | 13/19 | 400 |
| Secondary labels | Sans | 12/16 | 500 |
| Code and JSON | Medeo Mono | 13/20 | 400 |
| Small metadata | Mono or Sans | 12/16 | 400 |

Use tabular numerals for duration, status codes and counts; optional slashed zero in numeric Sans tables. Coding ligatures disabled by default; optional user preference. Avoid all-caps except HTTP verbs and short status labels. Respect 200% zoom.

## Semantic color system

See `../design/tokens.css` for the canonical initial values. Dark uses ink/navy-neutral surfaces with muted indigo accent; light uses cool paper and white. `--text`, `--muted`, `--surface`, `--border`, `--accent`, `--success`, `--warning`, `--danger`, `--info` express meaning rather than arbitrary per-component colors. Accent fill uses explicit on-accent text. Status chips use readable foreground and low-alpha background; never use colored text as the only cue. Validate WCAG contrast in implemented UI (4.5:1 for normal text, 3:1 for large text and relevant controls). Token colors are proposed, not audited contrast for every state.

## Spacing and geometry

4px base grid: 4, 8, 12, 16, 20, 24, 32, 40, 48. App bar 52px, standard control height 36px, dense control 32px, table row 36–40px, editor toolbar 40px, sidebar item 34px. Radius 6 controls, 8 panels, 12 dialogs; pill only for compact status. Borders 1px. Use shadow only for overlays and menus. Compact density may reduce rows to 32px, maintain accessible target size. Focus ring 2px with 2px offset. Motion 120–180ms, reduced-motion overrides.

## Component contracts

Button: primary for one main action in view, secondary for common actions, tertiary for icon actions; destructive explicitly labeled. Inputs: visible label, helper, error, disabled, focus; use mono for URLs and code. Tabs: active underline and keyboard arrows, announce panel. Tables: sortable headers, stable row ID, filter and empty state, horizontal scroll region. Status: icon + text + optional color; show HTTP method separately from response code. Dialog: focus trap and return, escape, labelled title; no destructive default. Toast: concise transient confirmation, persistent actionable errors in panel. Code editor: line numbers optional, selection copy, plain textarea fallback, keyboard accessible, no executing displayed code. Graph nodes: title, stable ID, state, transition conditions; list equivalent. Icons: original simple SVG or vetted Lucide package with its exact license notice retained; 16–20px, consistent stroke 1.75–2, text labels for critical actions.

## Design quality checks

Use screenshots at 1440×900, 1024×768 and 390×844; dark/light, keyboard, 200% zoom, reduced-motion, long names and error states. Never imply the static preview is a working UI. `../design/preview.html` is a layout reference; implementation must use shared components and real state. Verify fonts render offline and fallback works when font files absent.
