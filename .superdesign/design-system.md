# SteelBuild Pro design system

## Product context

SteelBuild Pro is a project-management web app for structural steel erectors. The users are project managers, superintendents and foremen who plan and track erection work: sequences (a building area or lift zone), the tasks inside each sequence, crews, cranes, deliveries, drawings, daily reports and release readiness.

Jobs to be done on the Schedule screen:

1. See what is being erected when, and what is late or blocked.
2. Build and re-plan the schedule fast: add, rename, re-date, link, indent, reorder and delete tasks without leaving the grid.
3. Understand why a task sits where it does (predecessor, readiness gate, constraint).
4. Compare against the baseline and find the critical path.

Key pages: Portfolio (`/`), Jobs, a job's tabs (Overview, Schedule, Sequences & Tasks, Readiness, Look-ahead, Deliveries, Drawings, Daily reports), My work.

The Schedule screen is a job tab at `/jobs/:id/schedule`. It is a dense desktop work surface (1280px and wider is the main case) that also has a fullscreen mode. Field users open it on tablets, so tap targets are 44px where it matters.

## Voice

Plain construction language. Sentence case everywhere. No all-caps labels. Buttons are verb first ("Add task", "Shift dates", "Fit project"). Dates read like `12/01` or `Dec 1`. Durations are work days (`5d`).

Domain words to use: sequence, task, milestone, summary, predecessor, lag, float, critical path, baseline, readiness, blocked, crew, crane, steel package, erection, bolt-up, decking, detailing, plumb and align, punch list.

## Color (CSS variables, light theme is the default)

| Token | Value | Use |
| --- | --- | --- |
| `--ks-bone` | `#f5f6f8` | App background behind panels |
| `--ks-paper` | `#ffffff` | Panels, grid, inputs |
| `--ks-surface` | `#f9fafb` | Hover, quiet fills |
| `--ks-rule` | `#e3e7ec` | Borders, grid lines |
| `--ks-rule-soft` | `#eef1f4` | Soft dividers, quiet banners |
| `--ks-ink` | `#101828` | Primary text |
| `--ks-ink-2` | `#344054` | Secondary text, summary bars |
| `--ks-muted` | `#5d6b7e` | Labels, helper text |
| `--ks-accent` | `#3b6a9a` | Steel blue: primary action, sequence bars, focus |
| `--ks-accent-ink` | `#1f3a5f` | Accent text, links |
| `--ks-accent-deep` | `#162b47` | Pressed accent |
| `--ks-accent-soft` | `#eaf0f7` | Accent wash |
| `--ks-selection` | `#f2f6fb` | Selected row |
| `--ks-brand` | `#f5bb00` | Safety yellow, used sparingly: logo, today marker |
| `--ks-graphite` / `-2` / `-3` | `#0b0e11` / `#141920` / `#1d242d` | Navigation rail, grid and timeline header band |
| `--ks-gantt-fill` | `#344054` | Task bars |
| `--ks-green` / `-soft` | `#147a3b` / `#e8f5ec` | On track, ready, complete |
| `--ks-amber` / `-soft` | `#a15c07` / `#fef4e2` | At risk, due soon |
| `--ks-red-strong` / `--ks-red-soft` | `#b42318` / `#fdecea` | Late, critical, blocked, delete |
| `--ks-blue` / `-soft` | `#1d4ed8` / `#eaf1fd` | Information |

Rules: status color always comes with a word or an icon. Red is for late, critical, blocked and destructive actions only. Yellow is not a button color.

## Type

- Sans: `Inter`, then system UI. Used for everything, including numbers.
- Numbers, dates and IDs use tabular figures (`font-variant-numeric: tabular-nums`).
- Mono: `IBM Plex Mono` only for code-like text and keyboard shortcuts.
- Sizes: grid text 12.5 to 13px, labels 12px medium in `--ks-muted`, helper text 11.5px, panel titles 14.5px semibold, page titles 20 to 24px semibold with -0.015em tracking.

## Shape, spacing, depth

- Radius: 4 to 6px on buttons and inputs, 8px on panels. Grid cells and Gantt bars are square or 2px.
- Borders do the separating: 1px `--ks-rule`. Shadows only on popovers, menus, dialogs and drawers.
- Spacing on a 4px step. Toolbars use 8px gaps. Panels use 12 to 16px padding.
- Grid row height 40px. Grid and timeline header 54px, dark graphite band with white text.

## Components

- Button: sizes sm (32px high) and default (36px); variants default (solid ink or accent), outline (white with rule border), secondary (soft gray fill, used for pressed toggles), ghost, destructive (red). Icons are lucide, 14 to 16px, stroke 2.
- Segmented control: joined outline buttons, the active one uses the secondary fill.
- Input and select: 1px rule border, white fill, 6px radius, accent focus ring.
- Pill: small rounded status label with an optional dot, in green, amber, red, blue or gray soft fills.
- Popover and dropdown menu: white, 1px border, 8px radius, soft shadow; menu items show the keyboard shortcut right-aligned in muted text.
- Drawer: right slide-over, 480 to 560px, for task details.
- Dialog: centered, used for destructive confirmation and bulk actions.

## Gantt vocabulary

- Summary row: bold name, bracket-style bar in `--ks-ink-2`.
- Erection sequence: bar in `--ks-accent`.
- Task: bar in `--ks-gantt-fill`, darker inner fill shows percent complete.
- Milestone: small diamond.
- Critical: 2px `--ks-red-strong` outline on the bar.
- Delayed: quiet red wash.
- Baseline: thin dashed outline under the bar.
- Today: vertical line in `--ks-brand`.
- Dependency links: thin elbow lines with an arrowhead, `--ks-muted`; the selected link is `--ks-accent`.
- Weekends and non-work days: faint `--ks-surface` column shading.

## Motion

Short and functional: 120 to 180ms ease-out on popovers, drawers and row hover reveals. No decorative animation. Respect reduced motion.

## Sample content for designs

Job: `25-014 Madison School`, erection schedule with 46 rows.

| WBS | Task / sequence | Days | Start | Finish | % | Predecessors | Ready | Crew | Health |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Building A (summary) | 24d | 12/01 | 01/05 | 35 | | | | On track |
| 1.1 | Seq 1: Gridlines A to D (sequence) | 9d | 12/01 | 12/11 | 80 | | Ready | Raising gang 1 | On track |
| 1.1.1 | Anchor bolt survey | 1d | 12/01 | 12/01 | 100 | | Ready | Layout | Complete |
| 1.1.2 | Erect columns and beams | 5d | 12/02 | 12/08 | 90 | 1.1.1 | Ready | Raising gang 1 | On track |
| 1.1.3 | Plumb, align and bolt-up | 3d | 12/09 | 12/11 | 40 | 1.1.2 | Ready | Bolt-up crew | At risk |
| 1.2 | Seq 2: Gridlines D to H (sequence) | 10d | 12/12 | 12/25 | 0 | 1.1.2 | 2 open | Raising gang 1 | At risk |
| 1.2.1 | Steel delivery, loads 4 to 6 (milestone) | 0d | 12/12 | 12/12 | 0 | | Blocked | | Late |
| 1.2.2 | Erect columns and beams | 6d | 12/12 | 12/19 | 0 | 1.2.1 | Blocked | Raising gang 1 | Late |
| 1.2.3 | Metal deck and shear studs | 4d | 12/22 | 12/25 | 0 | 1.2.2 | 1 open | Deck crew | On track |
| 1.3 | Roof framing and joists | 5d | 12/26 | 01/01 | 0 | 1.2.2 | | Raising gang 2 | On track |
| 1.4 | Final bolt-up and punch list | 2d | 01/02 | 01/05 | 0 | 1.3 | | Bolt-up crew | On track |
| 2 | Building B (summary) | 18d | 12/15 | 01/07 | 0 | | | | On track |
| 2.1 | Seq 3: Gym long-span trusses (sequence) | 8d | 12/15 | 12/24 | 0 | | 1 open | Raising gang 2 | On track |
| 2.2 | Crane demobilized (milestone) | 0d | 01/07 | 01/07 | 0 | 2.1 | | | On track |
