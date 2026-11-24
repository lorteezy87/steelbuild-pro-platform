# Personal settings integration

Extension mode: preserve the existing executive-steel tokens, Panel/Field/Button vocabulary, routes, logo, and 48px phone targets. No additional branding assets are required. Appearance controls use the current palette; contrast mode strengthens ink, borders and focus rings.

## Text size and viewer coordinates

`PreferencesRuntime` sets `--ks-text-scale` to 0.9 / 1 / 1.12 / 1.25. The html base is `14px * scale`, so rem typography and layout grow normally. A final screen-only stylesheet derives typography-only overrides for existing fixed-pixel font-size and line-height declarations (including lazy-loaded stylesheets); this addresses the application's many `text-[13px]` utilities. It does **not** use CSS zoom or transforms on any viewer ancestor, and does not rescale positions, SVG geometry, canvas sizes or pointer inputs. Print typography is unchanged.

Inspected: `features/drawings/viewer/SheetViewer.tsx` computes page points as `(clientX - rect.left - tx) / k` and pans with CSS-pixel client-coordinate deltas. `features/model/three/SteelScene.ts` normalizes client coordinates against canvas `getBoundingClientRect()`, while `Viewer3D.tsx` sizes its renderer from clientWidth/clientHeight. Without ancestor zoom/transforms, these coordinate systems stay aligned even when surrounding text and rem layout resize. Existing ResizeObservers handle layout changes. The 3D edit only caps the initial DPR by the chosen quality; worker building, BVH picking, motion DPR, quiet-window restoration and on-demand drawing are intact.

Read-only browser probe against the compiled development CSS confirmed that a `text-[13px]` element changes from 13px to 16.25px at XL while a 300px coordinate box remains exactly 300px wide at left=20px. No saved preferences or production rows were changed. The browser was signed out, so authenticated screen interaction was not exercised.

## Weeks and display units

`weekStart()` deliberately remains Monday: its consumers use the returned string as a timesheet/resource DB request key. `displayWeekStart()` implements Sunday/Monday **display** grouping and is used by the Formats monthly calendar and preview. Future calendar/grouping consumers must use `displayWeekStart()`; do not change stored timesheet weeks. Existing other modules' Monday-based DB requests are untouched.

`fmtDate`, `fmtDateShort`, `fmtDateTime`, `fmtAgo`, `fmtTons`, `fmtMoney`, and new `fmtLength` read effective preferences synchronously. Defaults preserve existing formatter output. Plain YYYY-MM-DD dates never shift time zones. Conversion constants and feet-inch rounding are pure in shared/units.ts. Numeric inputs and CSV exports keep raw stored values; report CSV currently serializes result row values rather than display helpers.

Legacy model lengths still use `MD.feet` outside this module's ownership. To make those follow the length preference, import `fmtLength` from `@/lib/format` and replace **UI display-only** `MD.feet(value)` calls in `client/src/features/model/sections.tsx`, `viewerPlugin.tsx`, `Model3D.tsx`, and the hover labels in `three/Viewer3D.tsx` with `fmtLength(value)`. These values are already feet. Keep `domain.ts` pure and leave IFC coordinates, calibration units, numeric editing values, domain summaries and the `viewerPlugin.tsx` PDF-export block unchanged. The scope permitted changes in `three/*` only for initial quality, so hover labels were not modified.

Other optional integration hooks requiring broader file permission: in `features/gantt/model.ts`, import `displayWeekStart as weekStart` instead of `weekStart` for the display timeline range (not for DB weeks). In `three/Viewer3D.tsx` `smoothTo`, set `reduced` to `getPrefs().appearance.reduceMotion || window.matchMedia("(prefers-reduced-motion: reduce)").matches` to additionally suppress camera preset tweens. The current change scope in `three/*` only authorized initial quality; CSS reduced motion already follows the personal preference across the rest of the interface.

## Notification kinds and digest correctness

The notifications table has no kind column and migrations are prohibited. New non-other notifications atomically create a `notification-kind:<id>` settings sidecar; legacy records use a tested title/link classifier. The digest counts unread records in `[now-24h, now)`, excludes previous digest records, and includes the latest four titles. Its `/settings?notifications=1` link opens a notification list.

A transaction inserts `digest:<userId>:<local YYYY-MM-DD>` with INSERT IGNORE and proceeds only for affectedRows=1. Both the claim and digest insert roll back on failure. This prevents duplicates across overlapping instances, including repeated DST hours; after a missing DST hour or brief outage it catches up later that local day. Digest opt-in bypasses event toggles. Claims and kind sidecars older than 14 days are pruned. Blank user timezone uses the organization zone (America/Phoenix fallback).

Quiet hours are client-only. Notifications and counts continue collecting. The global Sonner host is hidden while quiet (also suppressing action toasts); notification badge animation is disabled, but static counts and lists remain accessible. Email delivery is not implemented.
