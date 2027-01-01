# DESIGN.md — Techways ISP CRM Design System

## 1. Visual Theme & Atmosphere
**Direction:** *Crisp Architectural Operations* — calm, focused, high-contrast workspace built for daily ISP operations staff, partners, and non-technical administrators.

- **Character:** Clean cool-stone gallery canvas, sharp pure-white elevated surfaces, deep marine ink navigation anchor, and one deliberate fiber-teal accent.
- **Clarity first:** Every label uses simple, everyday words (per `AGENTS.md`). Avoid engineering or accounting jargon (`minor units`, `IOU clawback`, `entry group`, raw enum names).

## 2. Color Palette & Roles

| Role | Token | Hex | Usage |
|---|---|---|---|
| App canvas | `--isp-bg` | `#f3f6f7` | Main viewport background |
| Elevated surface | `--isp-surface` | `#ffffff` | Cards, tables, modals, inputs |
| Subtle surface | `--isp-surface-subtle` | `#f7f9fa` | Table headers, form sections |
| Primary border | `--isp-border` | `#dce4e7` | Hairline structural dividers & cards |
| Strong border | `--isp-border-strong` | `#c4d0d5` | Form inputs, secondary buttons |
| Sidebar anchor | `--isp-sidebar` | `#0b2533` | Sidebar & full-bleed login canvas |
| Sidebar hover | `--isp-sidebar-active` | `#163e52` | Inactive nav item hover state |
| Primary text | `--isp-text` | `#0b2533` | Headings, body copy, table cells |
| Muted text | `--isp-muted` | `#4b616d` | Descriptions, labels, helper text (WCAG AA >= 4.5:1) |
| Primary accent | `--isp-primary` | `#0d9488` | Primary buttons, active nav, active tab, links |
| Primary hover | `--isp-primary-hover` | `#0f766e` | Hover state for primary accent |
| Primary soft | `--isp-primary-soft` | `#e6f6f4` | Info boxes & info status pills |
| Success | `--isp-success` / soft | `#0f7a43` / `#e4f7ec` | Active status, paid bills, positive money |
| Warning | `--isp-warning` / soft | `#a15207` / `#fef4e2` | Pending, loan balance, paused status |
| Danger | `--isp-danger` / soft | `#c81e1e` / `#fdeaea` | Delete actions, owed back, closed/errors |

## 3. Typography Rules
- **Font family:** `Plus Jakarta Sans` (weights `400`, `500`, `600`, `700`), loaded via `next/font/google` in `apps/web/src/app/layout.tsx`.
- **No extra monospace font for money/counts:** Use `font-variant-numeric: tabular-nums` on table cells, KPI values, detail values, and `strong` numbers.
- **Scale discipline:**
  - Page `<h1>`: `1.5rem` (`24px`), weight `700`, letter-spacing `-0.02em`
  - Body text: `0.875rem` (`14px`), weight `400`, line-height `1.5`
  - UI / table / button labels: `0.8125rem` (`13px`), weight `500–600`, **sentence case** (avoid tracked `ALL CAPS`)
- **Money formatting:** Always use `formatMinor()` / `parseMoneyToMinor()` from `apps/web/src/lib/money.ts` with 2 decimal places (`USD 1,500.00`). Never show raw minor units.

## 4. Layout & Navigation
- **App shell:** Sticky `248px` deep-marine left sidebar + flexible main column with sticky frosted white topbar (`rgba(255,255,255,0.92)` + `blur(8px)`).
- **Grouped navigation sections:** `Main`, `Customers & Plans`, `Partners`, `Money`, `Admin`.
- **Content max-width:** `1280px` with `26px 28px 40px` breathing room (scales down cleanly on `<= 820px` viewports).
- **Zero visual clutter:** Open workspaces straight into live data (no hero banners inside the app). Avoid eyebrow kickers above headings, decorative non-interactive badges, and nested bordered card cages.

## 5. Components & States
- **Buttons:** Primary (`--isp-primary`), Secondary (outlined `--isp-border-strong`), Danger (`--isp-danger`), Ghost (transparent). Crisp `7px` radius, subtle `1px` active press.
- **Inputs & Selects:** `1px solid --isp-border-strong`, `7px` radius, teal focus ring (`0 0 0 3px rgba(13, 148, 136, 0.14)`).
- **Tables:** Full-width inside `.isp-table-wrap` with subtle `#f8fbfb` row hover and aligned `tabular-nums`.
- **Badges:** Reserved strictly for real semantic status cells (`Active`, `Paused`, `Closed`, `Paid`, `Unpaid`, `Trust`, `Loan`, `Owed back`).
- **Modals:** Frosted marine backdrop (`rgba(11, 37, 51, 0.52)` + `blur(4px)`), `14px` radius, smooth `180ms` lift-in entrance.

## 6. Motion & Accessibility
- **Explicit property transitions only** (`background-color`, `border-color`, `color`, `transform`, `box-shadow`) — never `transition: all`.
- **Timing:** `160ms cubic-bezier(0.22, 1, 0.36, 1)`.
- **Reduced motion:** `@media (prefers-reduced-motion: reduce)` collapses animations/transitions to near-instant.
- **Focus visibility:** `2px solid var(--isp-primary)` outline with `2px` offset on `:focus-visible`.

## 7. Do's and Don'ts
- **Do** reuse tokens from `packages/ui/src/styles.css` instead of hardcoding random hex colors.
- **Do** keep UI labels short, plain, and non-technical.
- **Don't** ask users for raw minor units/cents.
- **Don't** use `ALL CAPS` kickers, fake `"LIVE"` dots, or `transition: all`.
