# SteelBuild Pro — Executive dark theme

## Design and scope

This is a theme extension, not a redesign. Preserve Inter, the real SteelBuild Pro logo, existing navigation/routes, content density, spacing, card/button shapes, and restrained steel-blue/Signal Amber identity. Crisp text has priority over subtle gray-on-gray styling. The light palette remains intact except for semantic color-role cleanup that also repairs contrast defects.

## Appearance controls

The user menu contains **Appearance → Light / Dark / System** radio options. The small top-bar moon/sun button switches immediately to an explicit light/dark preference; choose System in the menu to resume following the OS. Preferences use the existing `localStorage.theme` key, survive refreshes, and synchronize between tabs. System listens to `prefers-color-scheme` changes. Storage failures fall back to an in-memory preference; invalid saved values fall back to light.

`client/index.html` applies the stored preference and the `<html class="dark">` before fonts/CSS/React load, sets the native `color-scheme`, and updates the browser `theme-color` meta (`#f5f6f8` light / `#0d1117` dark). React maintains the same behavior. No server or database preference is written.

## Dark token values

All existing `--ks-*` tokens and all shadcn theme tokens are explicitly defined in `.dark`. Solid fills and bright text hues are intentionally separate: `--ks-accent-ink` is for links, `--primary`/`--ks-accent` for blue actions, `--ks-red-strong` for alert text, `--ks-red-fill` for white-labeled serious alerts, and `--ks-solid` for white-labeled slate UI.

| Token                          | Dark value (resolved) | Definition              |
| ------------------------------ | --------------------- | ----------------------- |
| `--ks-graphite`                | `#0b0e11`             | `#0b0e11`               |
| `--ks-graphite-2`              | `#141920`             | `#141920`               |
| `--ks-graphite-3`              | `#1d242d`             | `#1d242d`               |
| `--ks-bone`                    | `#0d1117`             | `#0d1117`               |
| `--ks-paper`                   | `#161b22`             | `#161b22`               |
| `--ks-raised`                  | `#1c232c`             | `#1c232c`               |
| `--ks-surface`                 | `#1c232c`             | `#1c232c`               |
| `--ks-selection`               | `#1c3047`             | `#1c3047`               |
| `--ks-checked`                 | `#1c3047`             | `#1c3047`               |
| `--ks-rule`                    | `#2d3540`             | `#2d3540`               |
| `--ks-rule-soft`               | `#252d37`             | `#252d37`               |
| `--ks-ink`                     | `#eef2f6`             | `#eef2f6`               |
| `--ks-ink-2`                   | `#c9d1db`             | `#c9d1db`               |
| `--ks-muted`                   | `#aeb9c8`             | `#aeb9c8`               |
| `--ks-accent`                  | `#356da8`             | `#356da8`               |
| `--ks-accent-ink`              | `#7fb0ea`             | `#7fb0ea`               |
| `--ks-accent-deep`             | `#2b5d93`             | `#2b5d93`               |
| `--ks-accent-soft`             | `#1c3047`             | `#1c3047`               |
| `--ks-brand`                   | `#f5bb00`             | `#f5bb00`               |
| `--ks-brand-ink`               | `#f6c76a`             | `#f6c76a`               |
| `--ks-green`                   | `#86d9a0`             | `#86d9a0`               |
| `--ks-green-soft`              | `#152b20`             | `#152b20`               |
| `--ks-amber`                   | `#f6c76a`             | `#f6c76a`               |
| `--ks-amber-soft`              | `#322817`             | `#322817`               |
| `--ks-red`                     | `#ffaaa1`             | `#ffaaa1`               |
| `--ks-red-strong`              | `#ffaaa1`             | `#ffaaa1`               |
| `--ks-red-soft`                | `#351f24`             | `#351f24`               |
| `--ks-red-fill`                | `#b42318`             | `#b42318`               |
| `--ks-blue`                    | `#9bc1ff`             | `#9bc1ff`               |
| `--ks-blue-soft`               | `#1c2b44`             | `#1c2b44`               |
| `--ks-gray-soft`               | `#232b36`             | `#232b36`               |
| `--ks-orange`                  | `#f3ad80`             | `#f3ad80`               |
| `--ks-orange-soft`             | `#35281e`             | `#35281e`               |
| `--ks-hold`                    | `#344054`             | `#344054`               |
| `--ks-solid`                   | `#26394f`             | `#26394f`               |
| `--ks-solid-ink`               | `#ffffff`             | `#ffffff`               |
| `--ks-sidebar-muted`           | `#aeb9c8`             | `#aeb9c8`               |
| `--ks-sidebar-link`            | `#9bc1ff`             | `#9bc1ff`               |
| `--ks-sidebar-amber`           | `#f6c76a`             | `#f6c76a`               |
| `--ks-sidebar-red`             | `#ffaaa1`             | `#ffaaa1`               |
| `--ks-sidebar-orange`          | `#f3ad80`             | `#f3ad80`               |
| `--ks-sidebar-selected`        | `#26394f`             | `#26394f`               |
| `--ks-gantt-fill`              | `#526e8d`             | `#526e8d`               |
| `--ks-drawing-paper`           | `#ffffff`             | `#ffffff`               |
| `--ks-drawing-ink`             | `#1b1f23`             | `#1b1f23`               |
| `--background`                 | `#0d1117`             | `var(--ks-bone)`        |
| `--foreground`                 | `#eef2f6`             | `var(--ks-ink)`         |
| `--card`                       | `#161b22`             | `var(--ks-paper)`       |
| `--card-foreground`            | `#eef2f6`             | `var(--ks-ink)`         |
| `--popover`                    | `#1c232c`             | `var(--ks-raised)`      |
| `--popover-foreground`         | `#eef2f6`             | `var(--ks-ink)`         |
| `--primary`                    | `#356da8`             | `var(--ks-accent)`      |
| `--primary-foreground`         | `#ffffff`             | `var(--ks-solid-ink)`   |
| `--secondary`                  | `#232b36`             | `var(--ks-gray-soft)`   |
| `--secondary-foreground`       | `#eef2f6`             | `var(--ks-ink)`         |
| `--muted`                      | `#232b36`             | `var(--ks-gray-soft)`   |
| `--muted-foreground`           | `#aeb9c8`             | `var(--ks-muted)`       |
| `--accent`                     | `#1c3047`             | `var(--ks-accent-soft)` |
| `--accent-foreground`          | `#eef2f6`             | `var(--ks-ink)`         |
| `--destructive`                | `#b42318`             | `var(--ks-red-fill)`    |
| `--destructive-foreground`     | `#ffffff`             | `var(--ks-solid-ink)`   |
| `--border`                     | `#2d3540`             | `var(--ks-rule)`        |
| `--input`                      | `#607086`             | `#607086`               |
| `--ring`                       | `#7fb0ea`             | `var(--ks-accent-ink)`  |
| `--chart-1`                    | `#7fb0ea`             | `#7fb0ea`               |
| `--chart-2`                    | `#9bc1ff`             | `#9bc1ff`               |
| `--chart-3`                    | `#a9c5df`             | `#a9c5df`               |
| `--chart-4`                    | `#86d9a0`             | `#86d9a0`               |
| `--chart-5`                    | `#f6c76a`             | `#f6c76a`               |
| `--sidebar`                    | `#0b0e11`             | `var(--ks-graphite)`    |
| `--sidebar-foreground`         | `#c9d1db`             | `var(--ks-ink-2)`       |
| `--sidebar-primary`            | `#f5bb00`             | `var(--ks-brand)`       |
| `--sidebar-primary-foreground` | `#0b0e11`             | `var(--ks-graphite)`    |
| `--sidebar-accent`             | `#1d242d`             | `var(--ks-graphite-3)`  |
| `--sidebar-accent-foreground`  | `#ffffff`             | `var(--ks-solid-ink)`   |
| `--sidebar-border`             | `#2d3540`             | `var(--ks-rule)`        |
| `--sidebar-ring`               | `#f5bb00`             | `var(--ks-brand)`       |

## Measured WCAG 2.1 contrast

Calculated with Python from the actual CSS declarations, using sRGB relative luminance: linear channel = `c / 12.92` for `c <= 0.04045`, otherwise `((c + 0.055) / 1.055) ** 2.4`; luminance = `0.2126 R + 0.7152 G + 0.0722 B`; contrast = `(Llighter + 0.05) / (Ldarker + 0.05)`. Every supported body-text pair below is at least **4.5:1**; primary text is at least **7:1**. Rules, data fills, and color-only dots are not text roles. Disabled controls are deliberately excluded from body-text requirements. Chart percentages have their own paper-backed label so contrast does not depend on completion percentage.

The matrix includes canvas/cards/popovers, muted/selected/hover surfaces, every tinted pill, action fills/hover, and always-dark sidebar/viewer chrome. The light column confirms the migration does not introduce light-theme regressions. Shadcn card/popover/foreground/secondary/muted/accent combinations map directly to these measured pairs. Sonner status labels use the same pill pairs. Workflow labels remain primary ink on a 10% hue mixed with paper: pure-white and pure-black worst-case bounds both exceed 7:1 in both modes. Configured numeric text colors are checked at runtime against all work surfaces; unsafe text falls back to ink while its color cue remains a short underline.

| Text/background role                          | Dark text | Dark background | Dark contrast | Light contrast | Required |
| --------------------------------------------- | --------- | --------------- | ------------: | -------------: | -------: |
| Primary on --ks-bone                          | `#eef2f6` | `#0d1117`       |       16.82:1 |        16.41:1 |      7:1 |
| Primary on --ks-paper                         | `#eef2f6` | `#161b22`       |       15.38:1 |        17.75:1 |      7:1 |
| Primary on --ks-raised                        | `#eef2f6` | `#1c232c`       |       14.08:1 |        17.75:1 |      7:1 |
| Primary on --ks-surface                       | `#eef2f6` | `#1c232c`       |       14.08:1 |        16.98:1 |      7:1 |
| Primary on --ks-gray-soft                     | `#eef2f6` | `#232b36`       |       12.70:1 |        15.96:1 |      7:1 |
| Primary on --ks-accent-soft                   | `#eef2f6` | `#1c3047`       |       11.94:1 |        15.47:1 |      7:1 |
| Primary on --ks-green-soft                    | `#eef2f6` | `#152b20`       |       13.35:1 |        15.81:1 |      7:1 |
| Primary on --ks-amber-soft                    | `#eef2f6` | `#322817`       |       12.86:1 |        16.27:1 |      7:1 |
| Primary on --ks-red-soft                      | `#eef2f6` | `#351f24`       |       13.60:1 |        15.52:1 |      7:1 |
| Primary on --ks-blue-soft                     | `#eef2f6` | `#1c2b44`       |       12.63:1 |        15.63:1 |      7:1 |
| Primary on --ks-orange-soft                   | `#eef2f6` | `#35281e`       |       12.67:1 |        15.93:1 |      7:1 |
| Secondary on --ks-bone                        | `#c9d1db` | `#0d1117`       |       12.28:1 |         9.67:1 |    4.5:1 |
| Secondary on --ks-paper                       | `#c9d1db` | `#161b22`       |       11.22:1 |        10.46:1 |    4.5:1 |
| Secondary on --ks-raised                      | `#c9d1db` | `#1c232c`       |       10.28:1 |        10.46:1 |    4.5:1 |
| Secondary on --ks-surface                     | `#c9d1db` | `#1c232c`       |       10.28:1 |        10.01:1 |    4.5:1 |
| Secondary on --ks-gray-soft                   | `#c9d1db` | `#232b36`       |        9.27:1 |         9.41:1 |    4.5:1 |
| Secondary on --ks-accent-soft                 | `#c9d1db` | `#1c3047`       |        8.72:1 |         9.12:1 |    4.5:1 |
| Secondary on --ks-green-soft                  | `#c9d1db` | `#152b20`       |        9.75:1 |         9.32:1 |    4.5:1 |
| Secondary on --ks-amber-soft                  | `#c9d1db` | `#322817`       |        9.39:1 |         9.59:1 |    4.5:1 |
| Secondary on --ks-red-soft                    | `#c9d1db` | `#351f24`       |        9.93:1 |         9.15:1 |    4.5:1 |
| Secondary on --ks-blue-soft                   | `#c9d1db` | `#1c2b44`       |        9.22:1 |         9.22:1 |    4.5:1 |
| Secondary on --ks-orange-soft                 | `#c9d1db` | `#35281e`       |        9.25:1 |         9.39:1 |    4.5:1 |
| Muted on --ks-bone                            | `#aeb9c8` | `#0d1117`       |        9.53:1 |         5.02:1 |    4.5:1 |
| Muted on --ks-paper                           | `#aeb9c8` | `#161b22`       |        8.71:1 |         5.43:1 |    4.5:1 |
| Muted on --ks-raised                          | `#aeb9c8` | `#1c232c`       |        7.97:1 |         5.43:1 |    4.5:1 |
| Muted on --ks-surface                         | `#aeb9c8` | `#1c232c`       |        7.97:1 |         5.19:1 |    4.5:1 |
| Muted on --ks-gray-soft                       | `#aeb9c8` | `#232b36`       |        7.19:1 |         4.88:1 |    4.5:1 |
| Muted on --ks-accent-soft                     | `#aeb9c8` | `#1c3047`       |        6.76:1 |         4.73:1 |    4.5:1 |
| Muted on --ks-green-soft                      | `#aeb9c8` | `#152b20`       |        7.56:1 |         4.83:1 |    4.5:1 |
| Muted on --ks-amber-soft                      | `#aeb9c8` | `#322817`       |        7.28:1 |         4.98:1 |    4.5:1 |
| Muted on --ks-red-soft                        | `#aeb9c8` | `#351f24`       |        7.70:1 |         4.75:1 |    4.5:1 |
| Muted on --ks-blue-soft                       | `#aeb9c8` | `#1c2b44`       |        7.15:1 |         4.78:1 |    4.5:1 |
| Muted on --ks-orange-soft                     | `#aeb9c8` | `#35281e`       |        7.17:1 |         4.87:1 |    4.5:1 |
| Link on --ks-bone                             | `#7fb0ea` | `#0d1117`       |        8.38:1 |        10.62:1 |    4.5:1 |
| Link on --ks-paper                            | `#7fb0ea` | `#161b22`       |        7.66:1 |        11.48:1 |    4.5:1 |
| Link on --ks-raised                           | `#7fb0ea` | `#1c232c`       |        7.01:1 |        11.48:1 |    4.5:1 |
| Link on --ks-surface                          | `#7fb0ea` | `#1c232c`       |        7.01:1 |        10.99:1 |    4.5:1 |
| Link on --ks-gray-soft                        | `#7fb0ea` | `#232b36`       |        6.33:1 |        10.33:1 |    4.5:1 |
| Link on --ks-accent-soft                      | `#7fb0ea` | `#1c3047`       |        5.95:1 |        10.01:1 |    4.5:1 |
| Link on --ks-green-soft                       | `#7fb0ea` | `#152b20`       |        6.65:1 |        10.23:1 |    4.5:1 |
| Link on --ks-amber-soft                       | `#7fb0ea` | `#322817`       |        6.41:1 |        10.53:1 |    4.5:1 |
| Link on --ks-red-soft                         | `#7fb0ea` | `#351f24`       |        6.77:1 |        10.04:1 |    4.5:1 |
| Link on --ks-blue-soft                        | `#7fb0ea` | `#1c2b44`       |        6.29:1 |        10.12:1 |    4.5:1 |
| Link on --ks-orange-soft                      | `#7fb0ea` | `#35281e`       |        6.31:1 |        10.31:1 |    4.5:1 |
| Green pill                                    | `#86d9a0` | `#152b20`       |        8.90:1 |         4.82:1 |    4.5:1 |
| Green label on --ks-bone                      | `#86d9a0` | `#0d1117`       |       11.22:1 |         5.01:1 |    4.5:1 |
| Green label on --ks-paper                     | `#86d9a0` | `#161b22`       |       10.25:1 |         5.42:1 |    4.5:1 |
| Green label on --ks-raised                    | `#86d9a0` | `#1c232c`       |        9.39:1 |         5.42:1 |    4.5:1 |
| Green label on --ks-gray-soft                 | `#86d9a0` | `#232b36`       |        8.47:1 |         4.87:1 |    4.5:1 |
| Green label on --ks-accent-soft               | `#86d9a0` | `#1c3047`       |        7.96:1 |         4.72:1 |    4.5:1 |
| Amber pill                                    | `#f6c76a` | `#322817`       |        9.16:1 |         4.75:1 |    4.5:1 |
| Amber label on --ks-bone                      | `#f6c76a` | `#0d1117`       |       11.98:1 |         4.80:1 |    4.5:1 |
| Amber label on --ks-paper                     | `#f6c76a` | `#161b22`       |       10.95:1 |         5.19:1 |    4.5:1 |
| Amber label on --ks-raised                    | `#f6c76a` | `#1c232c`       |       10.03:1 |         5.19:1 |    4.5:1 |
| Amber label on --ks-gray-soft                 | `#f6c76a` | `#232b36`       |        9.04:1 |         4.67:1 |    4.5:1 |
| Amber label on --ks-accent-soft               | `#f6c76a` | `#1c3047`       |        8.51:1 |         4.52:1 |    4.5:1 |
| Red pill                                      | `#ffaaa1` | `#351f24`       |        8.39:1 |         5.75:1 |    4.5:1 |
| Red label on --ks-bone                        | `#ffaaa1` | `#0d1117`       |       10.38:1 |         6.08:1 |    4.5:1 |
| Red label on --ks-paper                       | `#ffaaa1` | `#161b22`       |        9.49:1 |         6.57:1 |    4.5:1 |
| Red label on --ks-raised                      | `#ffaaa1` | `#1c232c`       |        8.68:1 |         6.57:1 |    4.5:1 |
| Red label on --ks-gray-soft                   | `#ffaaa1` | `#232b36`       |        7.83:1 |         5.91:1 |    4.5:1 |
| Red label on --ks-accent-soft                 | `#ffaaa1` | `#1c3047`       |        7.37:1 |         5.73:1 |    4.5:1 |
| Blue pill                                     | `#9bc1ff` | `#1c2b44`       |        7.76:1 |         5.90:1 |    4.5:1 |
| Blue label on --ks-bone                       | `#9bc1ff` | `#0d1117`       |       10.33:1 |         6.20:1 |    4.5:1 |
| Blue label on --ks-paper                      | `#9bc1ff` | `#161b22`       |        9.44:1 |         6.70:1 |    4.5:1 |
| Blue label on --ks-raised                     | `#9bc1ff` | `#1c232c`       |        8.65:1 |         6.70:1 |    4.5:1 |
| Blue label on --ks-gray-soft                  | `#9bc1ff` | `#232b36`       |        7.80:1 |         6.03:1 |    4.5:1 |
| Blue label on --ks-accent-soft                | `#9bc1ff` | `#1c3047`       |        7.34:1 |         5.84:1 |    4.5:1 |
| Orange pill                                   | `#f3ad80` | `#35281e`       |        7.53:1 |         5.19:1 |    4.5:1 |
| Orange label on --ks-bone                     | `#f3ad80` | `#0d1117`       |       10.00:1 |         5.34:1 |    4.5:1 |
| Orange label on --ks-paper                    | `#f3ad80` | `#161b22`       |        9.14:1 |         5.78:1 |    4.5:1 |
| Orange label on --ks-raised                   | `#f3ad80` | `#1c232c`       |        8.37:1 |         5.78:1 |    4.5:1 |
| Orange label on --ks-gray-soft                | `#f3ad80` | `#232b36`       |        7.55:1 |         5.20:1 |    4.5:1 |
| Orange label on --ks-accent-soft              | `#f3ad80` | `#1c3047`       |        7.10:1 |         5.04:1 |    4.5:1 |
| Gray pill                                     | `#c9d1db` | `#232b36`       |        9.27:1 |         9.41:1 |    4.5:1 |
| Legacy orange/steel pill                      | `#7fb0ea` | `#1c3047`       |        5.95:1 |        10.01:1 |    4.5:1 |
| Solid ink pill / toolbar                      | `#ffffff` | `#26394f`       |       11.79:1 |        17.75:1 |    4.5:1 |
| On hold pill                                  | `#ffffff` | `#344054`       |       10.46:1 |        10.46:1 |    4.5:1 |
| Solid serious-alert pill / destructive button | `#ffffff` | `#b42318`       |        6.57:1 |         6.57:1 |    4.5:1 |
| Primary button                                | `#ffffff` | `#356da8`       |        5.38:1 |        11.48:1 |    4.5:1 |
| Primary button hover                          | `#ffffff` | `#2b5d93`       |        6.80:1 |        14.28:1 |    4.5:1 |
| Brand label                                   | `#f6c76a` | `#161b22`       |       10.95:1 |         5.90:1 |    4.5:1 |
| Sidebar / viewer primary                      | `#ffffff` | `#1d242d`       |       15.64:1 |        15.64:1 |      7:1 |
| Sidebar secondary                             | `#c9d1db` | `#1d242d`       |       10.15:1 |        10.69:1 |    4.5:1 |
| Sidebar / viewer --ks-sidebar-muted           | `#aeb9c8` | `#1d242d`       |        7.88:1 |         7.88:1 |    4.5:1 |
| Sidebar / viewer --ks-sidebar-link            | `#9bc1ff` | `#1d242d`       |        8.54:1 |         8.54:1 |    4.5:1 |
| Sidebar / viewer --ks-sidebar-amber           | `#f6c76a` | `#1d242d`       |        9.90:1 |         9.90:1 |    4.5:1 |
| Sidebar / viewer --ks-sidebar-red             | `#ffaaa1` | `#1d242d`       |        8.58:1 |         8.58:1 |    4.5:1 |
| Sidebar / viewer --ks-sidebar-orange          | `#f3ad80` | `#1d242d`       |        8.27:1 |         8.27:1 |    4.5:1 |
| Sidebar selected / active item                | `#ffffff` | `#26394f`       |       11.79:1 |        11.79:1 |      7:1 |
| Brand on rail                                 | `#f5bb00` | `#0b0e11`       |       11.05:1 |        11.05:1 |    4.5:1 |
| Brand button / rail badge                     | `#0b0e11` | `#f5bb00`       |       11.05:1 |        11.05:1 |    4.5:1 |
| Drawing overlay badge                         | `#ffffff` | `#1b1f23`       |       16.58:1 |        16.58:1 |      7:1 |

## Implementation rules

- UI surfaces use `bg-card`, `bg-popover`, `bg-background`, or `bg-[var(--ks-paper)]`. Never add `bg-white`, hard-coded neutral hex colors, or generic gray Tailwind colors to work-area UI.
- Body text uses `--ks-ink`, `--ks-ink-2`, or `--ks-muted`; links use `--ks-accent-ink`. Do not use `text-primary` for links: primary is a fill role in dark mode.
- Keep white text only on a fill that stays dark/colored in both themes (`--primary`, `--ks-solid`, `--ks-hold`, `--ks-red-fill`, or graphite). Never pair white text with `--ks-ink`, `--ks-accent-ink`, or bright status text tokens.
- SVG supports `var(--token)` directly. When a chart/canvas library requires concrete colors, call `readCssToken("--ks-ink")` from `@/lib/theme` during redraw, not module initialization. React charts use `useThemeTokens(STABLE_TOKEN_ARRAY)` from `@/hooks/useThemeTokens`, which refreshes on the resolved theme. Include those colors in canvas-redraw dependencies.
- Legends, chart axes, tooltips, and numeric labels must use text tokens even if the data series use different fills. Arbitrary administrator-selected state colors are dots/tints, not unvalidated text colors.
- Drawing canvases, thumbnails, comparison sheet images, and PDF export are fixed **white paper** (`--ks-drawing-paper`, never theme-inverted). Annotation/highlight/compare hex colors are document data and remain stable across themes; only surrounding toolbar/panels/prompts adopt the theme.

## Intentional fixed colors / ownership boundaries

Drawing rendering/export/markups (`features/drawings/pdf.ts`, `viewer/SheetViewer.tsx`, `viewer/MarkupLayer.tsx`, `viewer/marks.ts`, `viewer/compare.ts`, `viewer/exportPdf.ts`) retain fixed paper and document annotation colors so saved PDFs and comparisons are unchanged. Admin editor hex defaults are persisted user-color data, not UI surfaces; their text is guarded by `readableDataColor` when rendered. Shadcn chart selectors containing `#ccc`/`#fff` match third-party SVG defaults and replace them with tokens; they are not palette declarations.

No changes were made to `client/src/pages/job/Drawings.tsx`, `client/src/features/drawings/Bulk*.tsx`, anything in `client/src/features/model/`, `server/`, `shared/`, or `scripts/`. Those concurrent owners must remove any remaining hard-coded work-area colors in their files. See the completion report for a fresh file:line inventory.

## Final verification and remaining owner actions

Verified after the final theme changes: `npx tsc --noEmit` clean; `DATABASE_URL='' pnpm test` passes **24 suites / 332 tests**, including 11 new theme regression tests; `pnpm build` succeeds. Tests explicitly disconnect the real database to honor the no-write restriction. The build emits only the non-blocking >500 kB chunk advisory for the app and the concurrently developed 3D viewer. `git diff --check -- client docs` is clean. Verification was by code inspection and automated checks; no browser screenshots or temporary preview route/files were needed. The running port-3000 dev server was not started, stopped, or restarted; no Git commit/push or database write was performed.

Two unresolved solid-fill/white-label pairs remain in files owned by concurrent builders (inventory taken at completion):

- `client/src/features/drawings/BulkDialogs.tsx:148`
- `client/src/features/model/PieceBulkBar.tsx:133`

Both use `bg-[var(--ks-red-strong)] text-white hover:bg-[var(--ks-red)]`. Those tokens become bright red text hues in Dark; the owning builders should use `bg-destructive text-destructive-foreground hover:bg-destructive/90` (or `--ks-red-fill` with white text) instead. No hard-coded `bg-white` work-area uses remained in those protected files at the last inventory.

Intentional, unconverted document/data colors include `features/drawings/viewer/marks.ts:44–50` (saved markup palette), `viewer/compare.ts:9–11,36` (document comparison palette and white pixels), `viewer/exportPdf.ts:85` (export fallback), `viewer/MarkupLayer.tsx:5,52–53` (fixed paper halo and document labels), `features/drawings/pdf.ts:160–298` (PDF/thumbnail paper and title-block annotation data), and `viewer/SheetViewer.tsx:370,561,594,1793–1838` (white rendering pixels and annotation overlays). Fixed admin color defaults remain at `features/admin/Workflows.tsx:68`, `features/admin/WorkflowStructure.tsx:82`, and `features/admin/CustomFields.tsx:373,410,483`; these are persisted user-color defaults, not UI theme colors. Their numeric text presentation is now contrast-guarded. `components/ui/chart.tsx:56` contains third-party `#ccc`/`#fff` selector matches, not hard-coded UI fills.

## Files changed for this theme (82)

All paths below are relative to the project root. Changes made by the concurrent model/drawings builders are intentionally excluded.

```text
client/CONVENTIONS.md
client/index.html
client/src/App.tsx
client/src/components/AIChatBox.tsx
client/src/components/DashboardLayout.tsx
client/src/components/ErrorBoundary.tsx
client/src/components/ManusDialog.tsx
client/src/components/ks/Collab.tsx
client/src/components/ks/Controls.tsx
client/src/components/ks/CustomFields.tsx
client/src/components/ks/Layout.tsx
client/src/components/ks/Status.tsx
client/src/components/shell/AppShell.tsx
client/src/components/shell/SignIn.tsx
client/src/components/ui/alert-dialog.tsx
client/src/components/ui/alert.tsx
client/src/components/ui/badge.tsx
client/src/components/ui/button.tsx
client/src/components/ui/checkbox.tsx
client/src/components/ui/context-menu.tsx
client/src/components/ui/dialog.tsx
client/src/components/ui/drawer.tsx
client/src/components/ui/dropdown-menu.tsx
client/src/components/ui/empty.tsx
client/src/components/ui/field.tsx
client/src/components/ui/form.tsx
client/src/components/ui/input-group.tsx
client/src/components/ui/input-otp.tsx
client/src/components/ui/input.tsx
client/src/components/ui/item.tsx
client/src/components/ui/menubar.tsx
client/src/components/ui/radio-group.tsx
client/src/components/ui/select.tsx
client/src/components/ui/sheet.tsx
client/src/components/ui/slider.tsx
client/src/components/ui/sonner.tsx
client/src/components/ui/tabs.tsx
client/src/components/ui/textarea.tsx
client/src/components/ui/tooltip.tsx
client/src/contexts/ThemeContext.tsx
client/src/features/admin/Editor.tsx
client/src/features/admin/Users.tsx
client/src/features/daily/ReportAttachments.tsx
client/src/features/daily/ReportEditor.tsx
client/src/features/drawings/Forms.tsx
client/src/features/drawings/ImportDialog.tsx
client/src/features/drawings/SetDrawer.tsx
client/src/features/drawings/SheetDrawer.tsx
client/src/features/drawings/viewer/Panels.tsx
client/src/features/drawings/viewer/SheetViewer.tsx
client/src/features/gantt/Timeline.tsx
client/src/features/gantt/WbsGrid.tsx
client/src/features/logs/LogsWorkspace.tsx
client/src/features/portfolio/Charts.tsx
client/src/features/reports/FilterBuilder.tsx
client/src/features/reports/ReportResult.tsx
client/src/features/tasks/AssignPopover.tsx
client/src/features/tasks/BulkDialogs.tsx
client/src/features/tasks/GridControls.tsx
client/src/features/tasks/useWbsDrag.ts
client/src/hooks/useThemeTokens.ts
client/src/index.css
client/src/lib/theme.test.ts
client/src/lib/theme.ts
client/src/pages/ApiDocs.tsx
client/src/pages/Bids.tsx
client/src/pages/ComponentShowcase.tsx
client/src/pages/DashboardView.tsx
client/src/pages/Dashboards.tsx
client/src/pages/Jobs.tsx
client/src/pages/NotFound.tsx
client/src/pages/ReportEditor.tsx
client/src/pages/Reports.tsx
client/src/pages/job/Activity.tsx
client/src/pages/job/Board.tsx
client/src/pages/job/Deliveries.tsx
client/src/pages/job/Documents.tsx
client/src/pages/job/Financials.tsx
client/src/pages/job/JobLayout.tsx
client/src/pages/job/Schedule.tsx
client/src/pages/job/Tasks.tsx
docs/DARK_THEME.md
```
