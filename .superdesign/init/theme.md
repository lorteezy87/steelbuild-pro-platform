# Theme

## Part 1: token summary

Tailwind CSS 4, configured in CSS (no tailwind.config file). Tokens are CSS variables in `client/src/index.css`. Light theme is the default; `.dark` is the executive dark theme.

### `:root`

```css
:root {
  /*
   * SteelBuild Pro: "Executive"
   * Bright white work surfaces on a light canvas, a Foundry Black side menu
   * that matches the logo field (#0B0E11), deep steel navy for actions and
   * Signal Amber (#F5BB00) only on dark ground. Contrast on white (#FFFFFF):
   * ink 17.7:1, ink-2 10.4:1, muted 5.5:1, accent-ink 11.6:1, accent 5.9:1,
   * green 5.0:1, amber 5.3:1, red-strong 6.5:1, blue 6.7:1, brand-ink 5.6:1.
   * Signal Amber on Foundry Black 11.4:1. Amber is never text on white.
   */
  --ks-graphite: #0b0e11;
  --ks-graphite-2: #141920;
  --ks-graphite-3: #1d242d;
  --ks-bone: #f5f6f8;
  --ks-paper: #ffffff;
  --ks-rule: #e3e7ec;
  --ks-rule-soft: #eef1f4;
  --ks-ink: #101828;
  --ks-ink-2: #344054;
  --ks-muted: #5d6b7e;
  --ks-accent: #3b6a9a;
  --ks-accent-ink: #1f3a5f;
  --ks-accent-deep: #162b47;
  --ks-accent-soft: #eaf0f7;
  --ks-brand: #f5bb00;
  --ks-brand-ink: #875c00;
  --ks-green: #147a3b;
  --ks-green-soft: #e8f5ec;
  --ks-amber: #a15c07;
  --ks-amber-soft: #fef4e2;
  --ks-red: #d92d20;
  --ks-red-strong: #b42318;
  --ks-red-soft: #fdecea;
  --ks-blue: #1d4ed8;
  --ks-blue-soft: #eaf1fd;
  --ks-gray-soft: #f1f3f6;
  --ks-hold: #344054;
  --ks-raised: #ffffff;
  --ks-surface: #f9fafb;
  --ks-selection: #f2f6fb;
  --ks-checked: #f5f8fc;
  --ks-solid: #101828;
  --ks-solid-ink: #ffffff;
  --ks-red-fill: #b42318;
  --ks-orange: #ad450e;
  --ks-orange-soft: #fff0e5;
  --ks-sidebar-muted: #aeb9c8;
  --ks-sidebar-link: #9bc1ff;
  --ks-sidebar-amber: #f6c76a;
  --ks-sidebar-red: #ffaaa1;
  --ks-sidebar-orange: #f3ad80;
  --ks-sidebar-selected: #26394f;
  --ks-gantt-fill: #344054;
  --ks-drawing-paper: #ffffff;
  --ks-drawing-ink: #1b1f23;

  --primary: var(--ks-accent-ink);
  --primary-foreground: #ffffff;
  --sidebar-primary: var(--ks-brand);
  --sidebar-primary-foreground: var(--ks-graphite);
  --chart-1: #1f3a5f;
  --chart-2: #3b6a9a;
  --chart-3: #8fb0d3;
  --chart-4: #157f3d;
  --chart-5: #c98a00;
  --radius: 8px;
  --background: var(--ks-bone);
  --foreground: var(--ks-ink);
  --card: var(--ks-paper);
  --card-foreground: var(--ks-ink);
  --popover: #ffffff;
  --popover-foreground: var(--ks-ink);
  --secondary: var(--ks-gray-soft);
  --secondary-foreground: var(--ks-ink);
  --muted: var(--ks-gray-soft);
  --muted-foreground: var(--ks-muted);
  --accent: var(--ks-gray-soft);
  --accent-foreground: var(--ks-ink);
  --destructive: var(--ks-red-strong);
  --destructive-foreground: #ffffff;
  --border: var(--ks-rule);
  --input: #cdd3db;
  --ring: var(--ks-accent);
  --sidebar: var(--ks-graphite);
  --sidebar-foreground: #d0d6dd;
  --sidebar-accent: var(--ks-graphite-3);
  --sidebar-accent-foreground: #ffffff;
  --sidebar-border: #1d242d;
  --sidebar-ring: var(--ks-brand);
}
```

### `.dark`

```css
.dark *));

@theme inline {
  --font-sans:
    "Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  --font-display:
    "Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  --font-mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  --radius-xs: 4px;
  --radius-sm: 5px;
  --radius-md: 6px;
  --radius-lg: 8px;
  --radius-xl: 10px;
  --radius-2xl: 12px;
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --color-card: var(--card);
  --color-card-foreground: var(--card-foreground);
  --color-popover: var(--popover);
  --color-popover-foreground: var(--popover-foreground);
  --color-primary: var(--primary);
  --color-primary-foreground: var(--primary-foreground);
  --color-secondary: var(--secondary);
  --color-secondary-foreground: var(--secondary-foreground);
  --color-muted: var(--muted);
  --color-muted-foreground: var(--muted-foreground);
  --color-accent: var(--accent);
  --color-accent-foreground: var(--accent-foreground);
  --color-destructive: var(--destructive);
  --color-destructive-foreground: var(--destructive-foreground);
  --color-border: var(--border);
  --color-input: var(--input);
  --color-ring: var(--ring);
  --color-chart-1: var(--chart-1);
  --color-chart-2: var(--chart-2);
  --color-chart-3: var(--chart-3);
  --color-chart-4: var(--chart-4);
  --color-chart-5: var(--chart-5);
  --color-sidebar: var(--sidebar);
  --color-sidebar-foreground: var(--sidebar-foreground);
  --color-sidebar-primary: var(--sidebar-primary);
  --color-sidebar-primary-foreground: var(--sidebar-primary-foreground);
  --color-sidebar-accent: var(--sidebar-accent);
  --color-sidebar-accent-foreground: var(--sidebar-accent-foreground);
  --color-sidebar-border: var(--sidebar-border);
  --color-sidebar-ring: var(--sidebar-ring);
}
```

### `@theme`

```css
@theme inline {
  --font-sans:
    "Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  --font-display:
    "Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  --font-mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  --radius-xs: 4px;
  --radius-sm: 5px;
  --radius-md: 6px;
  --radius-lg: 8px;
  --radius-xl: 10px;
  --radius-2xl: 12px;
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --color-card: var(--card);
  --color-card-foreground: var(--card-foreground);
  --color-popover: var(--popover);
  --color-popover-foreground: var(--popover-foreground);
  --color-primary: var(--primary);
  --color-primary-foreground: var(--primary-foreground);
  --color-secondary: var(--secondary);
  --color-secondary-foreground: var(--secondary-foreground);
  --color-muted: var(--muted);
  --color-muted-foreground: var(--muted-foreground);
  --color-accent: var(--accent);
  --color-accent-foreground: var(--accent-foreground);
  --color-destructive: var(--destructive);
  --color-destructive-foreground: var(--destructive-foreground);
  --color-border: var(--border);
  --color-input: var(--input);
  --color-ring: var(--ring);
  --color-chart-1: var(--chart-1);
  --color-chart-2: var(--chart-2);
  --color-chart-3: var(--chart-3);
  --color-chart-4: var(--chart-4);
  --color-chart-5: var(--chart-5);
  --color-sidebar: var(--sidebar);
  --color-sidebar-foreground: var(--sidebar-foreground);
  --color-sidebar-primary: var(--sidebar-primary);
  --color-sidebar-primary-foreground: var(--sidebar-primary-foreground);
  --color-sidebar-accent: var(--sidebar-accent);
  --color-sidebar-accent-foreground: var(--sidebar-accent-foreground);
  --color-sidebar-border: var(--sidebar-border);
  --color-sidebar-ring: var(--sidebar-ring);
}
```

## Part 2: raw source

### `client/src/index.css`

```css
@import "tailwindcss";
@import "tw-animate-css";

@custom-variant dark (&:is(.dark *));

@theme inline {
  --font-sans:
    "Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  --font-display:
    "Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  --font-mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  --radius-xs: 4px;
  --radius-sm: 5px;
  --radius-md: 6px;
  --radius-lg: 8px;
  --radius-xl: 10px;
  --radius-2xl: 12px;
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --color-card: var(--card);
  --color-card-foreground: var(--card-foreground);
  --color-popover: var(--popover);
  --color-popover-foreground: var(--popover-foreground);
  --color-primary: var(--primary);
  --color-primary-foreground: var(--primary-foreground);
  --color-secondary: var(--secondary);
  --color-secondary-foreground: var(--secondary-foreground);
  --color-muted: var(--muted);
  --color-muted-foreground: var(--muted-foreground);
  --color-accent: var(--accent);
  --color-accent-foreground: var(--accent-foreground);
  --color-destructive: var(--destructive);
  --color-destructive-foreground: var(--destructive-foreground);
  --color-border: var(--border);
  --color-input: var(--input);
  --color-ring: var(--ring);
  --color-chart-1: var(--chart-1);
  --color-chart-2: var(--chart-2);
  --color-chart-3: var(--chart-3);
  --color-chart-4: var(--chart-4);
  --color-chart-5: var(--chart-5);
  --color-sidebar: var(--sidebar);
  --color-sidebar-foreground: var(--sidebar-foreground);
  --color-sidebar-primary: var(--sidebar-primary);
  --color-sidebar-primary-foreground: var(--sidebar-primary-foreground);
  --color-sidebar-accent: var(--sidebar-accent);
  --color-sidebar-accent-foreground: var(--sidebar-accent-foreground);
  --color-sidebar-border: var(--sidebar-border);
  --color-sidebar-ring: var(--sidebar-ring);
}

:root {
  /*
   * SteelBuild Pro: "Executive"
   * Bright white work surfaces on a light canvas, a Foundry Black side menu
   * that matches the logo field (#0B0E11), deep steel navy for actions and
   * Signal Amber (#F5BB00) only on dark ground. Contrast on white (#FFFFFF):
   * ink 17.7:1, ink-2 10.4:1, muted 5.5:1, accent-ink 11.6:1, accent 5.9:1,
   * green 5.0:1, amber 5.3:1, red-strong 6.5:1, blue 6.7:1, brand-ink 5.6:1.
   * Signal Amber on Foundry Black 11.4:1. Amber is never text on white.
   */
  --ks-graphite: #0b0e11;
  --ks-graphite-2: #141920;
  --ks-graphite-3: #1d242d;
  --ks-bone: #f5f6f8;
  --ks-paper: #ffffff;
  --ks-rule: #e3e7ec;
  --ks-rule-soft: #eef1f4;
  --ks-ink: #101828;
  --ks-ink-2: #344054;
  --ks-muted: #5d6b7e;
  --ks-accent: #3b6a9a;
  --ks-accent-ink: #1f3a5f;
  --ks-accent-deep: #162b47;
  --ks-accent-soft: #eaf0f7;
  --ks-brand: #f5bb00;
  --ks-brand-ink: #875c00;
  --ks-green: #147a3b;
  --ks-green-soft: #e8f5ec;
  --ks-amber: #a15c07;
  --ks-amber-soft: #fef4e2;
  --ks-red: #d92d20;
  --ks-red-strong: #b42318;
  --ks-red-soft: #fdecea;
  --ks-blue: #1d4ed8;
  --ks-blue-soft: #eaf1fd;
  --ks-gray-soft: #f1f3f6;
  --ks-hold: #344054;
  --ks-raised: #ffffff;
  --ks-surface: #f9fafb;
  --ks-selection: #f2f6fb;
  --ks-checked: #f5f8fc;
  --ks-solid: #101828;
  --ks-solid-ink: #ffffff;
  --ks-red-fill: #b42318;
  --ks-orange: #ad450e;
  --ks-orange-soft: #fff0e5;
  --ks-sidebar-muted: #aeb9c8;
  --ks-sidebar-link: #9bc1ff;
  --ks-sidebar-amber: #f6c76a;
  --ks-sidebar-red: #ffaaa1;
  --ks-sidebar-orange: #f3ad80;
  --ks-sidebar-selected: #26394f;
  --ks-gantt-fill: #344054;
  --ks-drawing-paper: #ffffff;
  --ks-drawing-ink: #1b1f23;

  --primary: var(--ks-accent-ink);
  --primary-foreground: #ffffff;
  --sidebar-primary: var(--ks-brand);
  --sidebar-primary-foreground: var(--ks-graphite);
  --chart-1: #1f3a5f;
  --chart-2: #3b6a9a;
  --chart-3: #8fb0d3;
  --chart-4: #157f3d;
  --chart-5: #c98a00;
  --radius: 8px;
  --background: var(--ks-bone);
  --foreground: var(--ks-ink);
  --card: var(--ks-paper);
  --card-foreground: var(--ks-ink);
  --popover: #ffffff;
  --popover-foreground: var(--ks-ink);
  --secondary: var(--ks-gray-soft);
  --secondary-foreground: var(--ks-ink);
  --muted: var(--ks-gray-soft);
  --muted-foreground: var(--ks-muted);
  --accent: var(--ks-gray-soft);
  --accent-foreground: var(--ks-ink);
  --destructive: var(--ks-red-strong);
  --destructive-foreground: #ffffff;
  --border: var(--ks-rule);
  --input: #cdd3db;
  --ring: var(--ks-accent);
  --sidebar: var(--ks-graphite);
  --sidebar-foreground: #d0d6dd;
  --sidebar-accent: var(--ks-graphite-3);
  --sidebar-accent-foreground: #ffffff;
  --sidebar-border: #1d242d;
  --sidebar-ring: var(--ks-brand);
}

.dark {
  /* Executive dark. All text/fill contrast pairs are measured in docs/DARK_THEME.md.
   * Ink >= 7:1; secondary, muted, links and every status label >= 4.5:1.
   * Never use bright ink/link/status tokens as solid fills with white labels.
   * Drawing/annotation pixels deliberately retain their white-paper palette.
   */
  color-scheme: dark;
  --ks-graphite: #0b0e11;
  --ks-graphite-2: #141920;
  --ks-graphite-3: #1d242d;
  --ks-bone: #0d1117;
  --ks-paper: #161b22;
  --ks-raised: #1c232c;
  --ks-surface: #1c232c;
  --ks-selection: #1c3047;
  --ks-checked: #1c3047;
  --ks-rule: #2d3540;
  --ks-rule-soft: #252d37;
  --ks-ink: #eef2f6;
  --ks-ink-2: #c9d1db;
  --ks-muted: #aeb9c8;
  --ks-accent: #356da8;
  --ks-accent-ink: #7fb0ea;
  --ks-accent-deep: #2b5d93;
  --ks-accent-soft: #1c3047;
  --ks-brand: #f5bb00;
  --ks-brand-ink: #f6c76a;
  --ks-green: #86d9a0;
  --ks-green-soft: #152b20;
  --ks-amber: #f6c76a;
  --ks-amber-soft: #322817;
  --ks-red: #ffaaa1;
  --ks-red-strong: #ffaaa1;
  --ks-red-soft: #351f24;
  --ks-red-fill: #b42318;
  --ks-blue: #9bc1ff;
  --ks-blue-soft: #1c2b44;
  --ks-gray-soft: #232b36;
  --ks-orange: #f3ad80;
  --ks-orange-soft: #35281e;
  --ks-hold: #344054;
  --ks-solid: #26394f;
  --ks-solid-ink: #ffffff;
  --ks-sidebar-muted: #aeb9c8;
  --ks-sidebar-link: #9bc1ff;
  --ks-sidebar-amber: #f6c76a;
  --ks-sidebar-red: #ffaaa1;
  --ks-sidebar-orange: #f3ad80;
  --ks-sidebar-selected: #26394f;
  --ks-gantt-fill: #526e8d;
  --ks-drawing-paper: #ffffff;
  --ks-drawing-ink: #1b1f23;

  --background: var(--ks-bone);
  --foreground: var(--ks-ink);
  --card: var(--ks-paper);
  --card-foreground: var(--ks-ink);
  --popover: var(--ks-raised);
  --popover-foreground: var(--ks-ink);
  --primary: var(--ks-accent);
  --primary-foreground: var(--ks-solid-ink);
  --secondary: var(--ks-gray-soft);
  --secondary-foreground: var(--ks-ink);
  --muted: var(--ks-gray-soft);
  --muted-foreground: var(--ks-muted);
  --accent: var(--ks-accent-soft);
  --accent-foreground: var(--ks-ink);
  --destructive: var(--ks-red-fill);
  --destructive-foreground: var(--ks-solid-ink);
  --border: var(--ks-rule);
  --input: #607086;
  --ring: var(--ks-accent-ink);
  --chart-1: #7fb0ea;
  --chart-2: #9bc1ff;
  --chart-3: #a9c5df;
  --chart-4: #86d9a0;
  --chart-5: #f6c76a;
  --sidebar: var(--ks-graphite);
  --sidebar-foreground: var(--ks-ink-2);
  --sidebar-primary: var(--ks-brand);
  --sidebar-primary-foreground: var(--ks-graphite);
  --sidebar-accent: var(--ks-graphite-3);
  --sidebar-accent-foreground: var(--ks-solid-ink);
  --sidebar-border: var(--ks-rule);
  --sidebar-ring: var(--ks-brand);
}

@layer base {
  * {
    @apply border-border outline-ring/50;
  }
  html {
    font-size: 14px;
    color-scheme: light;
  }
  body {
    @apply bg-background text-foreground;
    font-family: var(--font-sans);
    font-feature-settings:
      "cv11" 1,
      "ss01" 1;
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;
  }
  code,
  kbd,
  pre,
  .font-mono {
    font-family: var(--font-mono);
  }
  h1,
  h2,
  h3 {
    font-family: var(--font-display);
    letter-spacing: -0.011em;
  }
  ::selection {
    background: var(--ks-accent-soft);
    color: var(--ks-ink);
  }
  input::placeholder,
  textarea::placeholder {
    color: var(--ks-muted);
    opacity: 1;
  }
  button:not(:disabled),
  [role="button"]:not([aria-disabled="true"]),
  [type="button"]:not(:disabled),
  [type="submit"]:not(:disabled),
  [type="reset"]:not(:disabled),
  a[href],
  select:not(:disabled),
  input[type="checkbox"]:not(:disabled),
  input[type="radio"]:not(:disabled) {
    @apply cursor-pointer;
  }
}

@layer components {
  /**
   * Custom container utility that centers content and adds responsive padding.
   * Usage: <div className="container">...</div>
   */
  .container {
    width: 100%;
    margin-left: auto;
    margin-right: auto;
    padding-left: 1rem;
    padding-right: 1rem;
  }

  .flex {
    min-height: 0;
    min-width: 0;
  }

  @media (min-width: 640px) {
    .container {
      padding-left: 1.5rem;
      padding-right: 1.5rem;
    }
  }

  @media (min-width: 1024px) {
    .container {
      padding-left: 2rem;
      padding-right: 2rem;
      max-width: 1280px;
    }
  }
}

@layer components {
  /* Numbers line up: IDs, sheet numbers, dates, money, tons */
  .num {
    font-family: var(--font-sans);
    font-variant-numeric: tabular-nums;
    font-feature-settings:
      "tnum" 1,
      "cv11" 1;
    letter-spacing: -0.005em;
  }
  /* Field labels and eyebrows: small, medium weight, sentence case */
  .label-caps {
    font-size: 12px;
    font-weight: 500;
    line-height: 1.3;
    letter-spacing: 0;
    color: var(--ks-muted);
  }
  /* Section and panel titles */
  .ks-section-title {
    font-size: 14.5px;
    font-weight: 600;
    line-height: 1.3;
    letter-spacing: -0.005em;
    color: var(--ks-ink);
  }
  /* Display text: page titles, job names */
  .ks-display {
    font-weight: 600;
    letter-spacing: -0.015em;
  }

  /* Exception cells (delayed / overbudget / late): quiet red wash, no stripes */
  .hazard {
    background-color: color-mix(in srgb, var(--ks-red-strong) 8%, transparent);
  }
  .hazard-amber {
    background-color: var(--ks-amber-soft);
  }
  /* Kept for older markup: a solid slate swatch, no tape */
  .ks-tape {
    background-color: var(--ks-hold);
  }

  /* Job header facts: one clean card, hairline dividers */
  .title-block {
    display: grid;
    border: 1px solid var(--ks-rule);
    border-radius: 10px;
    background: var(--ks-paper);
    box-shadow: 0 1px 2px rgba(16, 24, 40, 0.04);
  }
  .title-block > * {
    border-right: 1px solid var(--ks-rule-soft);
    padding: 10px 16px;
    min-width: 0;
  }
  .title-block > *:last-child {
    border-right: 0;
  }

  /* Theme-aware card on the work canvas */
  .ks-panel {
    background: var(--ks-paper);
    border: 1px solid var(--ks-rule);
    border-radius: 10px;
    box-shadow: 0 1px 2px rgba(16, 24, 40, 0.04);
  }
  .ks-panel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 48px;
    padding: 10px 16px;
    border-bottom: 1px solid var(--ks-rule-soft);
  }

  /* Tick-mark ruler for timelines */
  .ruler-ticks {
    background-image: linear-gradient(
      to right,
      var(--ks-rule) 1px,
      transparent 1px
    );
  }

  .recharts-cartesian-axis-tick-value {
    fill: var(--ks-muted);
  }
  .recharts-cartesian-axis-line,
  .recharts-cartesian-axis-tick-line {
    stroke: var(--ks-rule);
  }

  /* Data tables: light header band, hairline rows, generous padding */
  .ks-table {
    width: 100%;
    border-collapse: separate;
    border-spacing: 0;
    font-size: 13.5px;
  }
  .ks-table thead th {
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(--ks-surface);
    text-align: left;
    font-size: 12px;
    font-weight: 500;
    letter-spacing: 0;
    color: var(--ks-muted);
    padding: 9px 12px;
    border-bottom: 1px solid var(--ks-rule);
    white-space: nowrap;
  }
  .ks-table tbody td {
    padding: 9px 12px;
    border-bottom: 1px solid var(--ks-rule-soft);
    vertical-align: middle;
  }
  .ks-table tbody tr:last-child td {
    border-bottom: 0;
  }
  .ks-table tbody tr:hover td {
    background: var(--ks-surface);
  }
  /* Open-in-drawer row: navy left bar on a faint steel tint */
  .ks-table tbody tr.is-selected td {
    background: var(--ks-selection);
  }
  .ks-table tbody tr.is-selected td:first-child {
    box-shadow: inset 2px 0 0 var(--ks-accent-ink);
  }
  /* Multi-select (checkbox) rows, distinct from the open-in-drawer row. */
  .ks-table tbody tr.is-checked td {
    background: var(--ks-checked);
  }
  /* WBS drag-and-drop: drop line above/below, or nest-into highlight. */
  .ks-table tbody tr.ks-drop-before td {
    box-shadow: inset 0 2px 0 var(--ks-accent);
  }
  .ks-table tbody tr.ks-drop-after td {
    box-shadow: inset 0 -2px 0 var(--ks-accent);
  }
  .ks-table tbody tr.ks-drop-into td {
    background: var(--ks-accent-soft);
    box-shadow:
      inset 0 1px 0 var(--ks-accent),
      inset 0 -1px 0 var(--ks-accent);
  }
  .ks-table tbody tr.ks-dragging td {
    opacity: 0.45;
  }
  .ks-grip {
    cursor: grab;
    color: var(--ks-muted);
  }
  .ks-grip:hover {
    color: var(--ks-accent-ink);
  }
  .ks-grip:active {
    cursor: grabbing;
  }
  .ks-table td.right,
  .ks-table th.right {
    text-align: right;
  }

  /* Card tables: below the md breakpoint each row is a card, labeled from the column headings (see CardTable). */
  @media (max-width: 767px) {
    .ks-table.ks-cards {
      display: block;
      min-width: 0 !important;
      white-space: normal;
    }
    .ks-table.ks-cards > thead {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    .ks-table.ks-cards > tbody {
      display: block;
      padding: 8px;
    }
    .ks-table.ks-cards > tbody > tr {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px 14px;
      margin-bottom: 8px;
      padding: 12px 14px;
      border: 1px solid var(--ks-rule);
      border-radius: 10px;
      background: var(--ks-paper);
    }
    .ks-table.ks-cards > tbody > tr:last-child {
      margin-bottom: 0;
    }
    .ks-table.ks-cards > tbody > tr > td {
      display: block;
      min-width: 0;
      padding: 0;
      border: 0;
      background: transparent !important;
      text-align: left !important;
      overflow-wrap: anywhere;
    }
    .ks-table.ks-cards > tbody > tr > td::before {
      content: attr(data-label);
      display: block;
      margin-bottom: 1px;
      font-size: 11.5px;
      font-weight: 500;
      color: var(--ks-muted);
    }
    .ks-table.ks-cards > tbody > tr > td[data-label=""]::before,
    .ks-table.ks-cards > tbody > tr > td:not([data-label])::before,
    .ks-table.ks-cards > tbody > tr > td:first-child::before {
      display: none;
    }
    .ks-table.ks-cards > tbody > tr > td:first-child {
      grid-column: 1 / -1;
      font-size: 15px;
      font-weight: 600;
    }
    .ks-table.ks-cards > tbody > tr > td[data-wide],
    .ks-table.ks-cards > tbody > tr > td[colspan] {
      grid-column: 1 / -1;
    }
    .ks-table.ks-cards > tbody > tr > td:empty {
      display: none;
    }
    .ks-table.ks-cards > tbody > tr.is-selected {
      border-color: var(--ks-accent-ink);
      box-shadow: inset 3px 0 0 var(--ks-accent-ink);
    }
  }

  /* Field screens: 48px tap targets below the md breakpoint */
  @media (max-width: 767px) {
    .ks-touch
      button:not([role="checkbox"]):not([role="radio"]):not([role="switch"]),
    .ks-touch [role="button"],
    .ks-touch a[href],
    .ks-touch input:not([type="checkbox"]):not([type="radio"]),
    .ks-touch select,
    .ks-touch textarea {
      min-height: 48px;
    }
    /* Tick boxes keep their own shape; the tap area grows around them instead of stretching the box. */
    .ks-touch button:is([role="checkbox"], [role="radio"]) {
      position: relative;
      overflow: visible;
    }
    .ks-touch button:is([role="checkbox"], [role="radio"])::after {
      content: "";
      position: absolute;
      inset: -14px;
    }
  }
}

@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.001ms !important;
    transition-duration: 0.001ms !important;
  }
}

/* ------------------------------------------------------------------ */
/* Print / PDF documents (components/print/PrintDocument.tsx)          */
/* ------------------------------------------------------------------ */
@page {
  size: letter portrait;
  margin: 0.5in 0.5in 0.6in;
  @bottom-right {
    content: "Page " counter(page) " of " counter(pages);
    font-size: 8pt;
    color: #555;
  }
}
@page landscape {
  size: letter landscape;
  margin: 0.45in 0.5in 0.55in;
}
.ks-print-landscape .ks-print-sheet {
  page: landscape;
}
.ks-print-root {
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
@media print {
  html,
  body {
    background: #fff !important;
    color-scheme: light;
  }
  .ks-print-sheet {
    width: auto !important;
  }
}
.ks-print-section {
  margin-top: 14px;
}
.ks-print-section > h2 {
  border-bottom: 1px solid #262626;
  padding-bottom: 2px;
  margin-bottom: 6px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  break-after: avoid;
}
.ks-print-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 10px;
}
.ks-print-table th,
.ks-print-table td {
  border: 1px solid #a3a3a3;
  padding: 3px 5px;
  text-align: left;
  vertical-align: top;
}
.ks-print-table th {
  background: #f0f0f0;
  font-size: 9px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.ks-print-table td.num,
.ks-print-table th.num {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.ks-print-table thead {
  display: table-header-group;
}
.ks-print-table tr,
.ks-print-avoid-break {
  break-inside: avoid;
}
.ks-print-muted {
  color: #525252;
}

/* Personal preferences: typography/rem layout only; never zoom/transform the shell or viewers. */
@media screen {
  html {
    font-size: calc(14px * var(--ks-text-scale, 1));
  }
}
.ks-pref-select {
  width: 100%;
  min-height: 40px;
  padding: 8px 10px;
  border: 1px solid var(--ks-rule);
  border-radius: 6px;
  background: var(--ks-paper);
  color: var(--ks-ink);
  font: inherit;
}
.ks-pref-select:focus-visible {
  outline: 2px solid var(--ks-accent);
  outline-offset: 2px;
}
.ks-pref-check {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  cursor: pointer;
}
.ks-pref-check input {
  width: 18px;
  height: 18px;
  accent-color: var(--ks-accent-ink);
}
html[data-density="compact"] .ks-table :is(th, td) {
  padding: 6px 10px;
}
html[data-density="compact"] .ks-panel-head {
  min-height: 40px;
  padding: 6px 12px;
}
html[data-high-contrast="true"] {
  --ks-ink: #080d17;
  --ks-ink-2: #152238;
  --ks-muted: #344054;
  --ks-rule: #667085;
  --ks-rule-soft: #7e8b9d;
  --border: #667085;
  --input: #667085;
  --ring: #1d4ed8;
}
html.dark[data-high-contrast="true"] {
  --ks-ink: #ffffff;
  --ks-ink-2: #f1f5fa;
  --ks-muted: #d4dfed;
  --ks-rule: #a7b8cf;
  --ks-rule-soft: #899bb3;
  --border: #a7b8cf;
  --input: #a7b8cf;
  --ring: #b9d6ff;
}
html[data-high-contrast="true"] :focus-visible {
  outline: 3px solid var(--ring);
  outline-offset: 2px;
}
html[data-reduce-motion="true"] *,
html[data-reduce-motion="true"] *::before,
html[data-reduce-motion="true"] *::after {
  animation-duration: 0.001ms !important;
  animation-iteration-count: 1 !important;
  transition-duration: 0.001ms !important;
  scroll-behavior: auto !important;
}
html[data-quiet-hours="true"] [data-notification-badge] {
  animation: none !important;
  transition: none !important;
}
@media (max-width: 767px) {
  .ks-pref-select,
  .ks-pref-check {
    min-height: 48px;
  }
  html[data-density="compact"] .ks-touch .ks-panel-head {
    min-height: 48px;
  }
}

/* ------------------------------------------------------------------------------------------------
 * Full screen panels (client/src/hooks/useFullscreen.ts). Above the app header/sidebar (no z-index),
 * below menus, dialogs and toasts (z-50) so they keep working inside a full-screen panel.
 * ---------------------------------------------------------------------------------------------- */
.ks-fs {
  position: fixed !important;
  inset: 0 !important;
  z-index: 45 !important;
  width: auto !important;
  height: auto !important;
  max-width: none !important;
  max-height: none !important;
  margin: 0 !important;
  border-radius: 0 !important;
  background: var(--ks-paper);
  color: var(--ks-ink);
  overflow: auto;
  padding: calc(env(safe-area-inset-top) + 12px)
    calc(env(safe-area-inset-right) + 12px)
    calc(env(safe-area-inset-bottom) + 12px)
    calc(env(safe-area-inset-left) + 12px) !important;
}
/* Column panels: the marked viewer takes the leftover height; toolbars and selection bars keep theirs. */
.ks-fs[data-fs-flex] {
  display: flex !important;
  flex-direction: column !important;
}
.ks-fs [data-fs-grow] {
  flex: 1 1 0 !important;
  height: auto !important;
  min-height: 280px !important;
}
/* Grid panels (viewer beside a side panel): the marked viewer fills the window height. */
.ks-fs [data-fs-fill] {
  height: calc(100dvh - var(--ks-fs-offset, 120px)) !important;
  min-height: 280px !important;
}
/* Viewer-only full screen (3D model): the viewer box fills the window edge to edge. */
.ks-fs[data-fs-bare] {
  padding: env(safe-area-inset-top) env(safe-area-inset-right)
    env(safe-area-inset-bottom) env(safe-area-inset-left) !important;
  border-width: 0 !important;
  overflow: hidden !important;
  min-height: 0 !important;
}
/* Overlays that would sit under the floating full-screen bar move below it. */
.ks-fs[data-fs-bare] [data-fs-below-bar] {
  top: 64px !important;
}
@media (max-width: 639px) {
  .ks-fs[data-fs-bare] [data-fs-card] {
    top: 64px !important;
  }
}
html.ks-fs-open,
html.ks-fs-open body {
  overflow: hidden;
}
@media print {
  .ks-fs {
    position: static !important;
  }
}

/* ------------------------------------------------------------------
 * Verification workspace piece list. The 3D model box stays a fixed
 * 520px; only the list takes the remaining window height.
 * App header is h-14 (3.5rem); the column sticks 1rem below the top
 * of the scrolling <main> and keeps 1rem clear at the bottom.
 * ------------------------------------------------------------------ */
.ks-verif-left {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  min-width: 0;
}
/* The register grows with the bulk panel; the piece list itself always keeps
   room for ~9 rows so selecting pieces never shrinks to a sliver. */
.ks-verif-register {
  min-height: 320px;
}
.ks-verif-list {
  min-height: 20rem;
  max-height: 75vh;
}
@media (min-width: 1280px) {
  .ks-verif-left {
    position: sticky;
    top: 1rem;
  }
  /* Beside the model: the list gets the full window height. */
  .ks-verif-register[data-list="beside"] {
    height: calc(100dvh - 3.5rem - 2rem);
    min-height: 480px;
    overflow-y: auto;
  }
  .ks-verif-register[data-list="beside"] .ks-verif-list {
    max-height: none;
  }
}
/* List below the model: everything flows with the page (the list keeps its
   20rem–75vh box). The model moves with the page, so its wheel is cooperative:
   scroll moves the page until the model is clicked (Viewer3D). */
@media (min-width: 1280px) {
  .ks-verif-left[data-list="below"] {
    position: static;
  }
}

/* O73 — viewer-local piece marks; positions update only on rendered 3D frames. */
.sbp-piece-label-layer {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  font-family: var(--font-mono);
  z-index: 5;
}
.sbp-piece-label {
  position: absolute;
  left: 0;
  top: 0;
  box-sizing: border-box;
  height: 20px;
  padding: 2px 6px;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font: 10px/14px var(--font-mono);
  color: var(--ks-ink);
  background: color-mix(in srgb, var(--ks-paper) 94%, transparent);
  border: 1px solid var(--ks-rule);
  border-radius: 3px;
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--ks-paper) 65%, transparent);
  pointer-events: none;
}
.sbp-piece-label[hidden] {
  display: none;
}
.sbp-piece-label-unmarked {
  color: var(--ks-muted);
  font-style: italic;
}
.sbp-piece-label-selected {
  color: var(--ks-ink);
  border-color: var(--ks-orange);
  background: var(--ks-orange-soft);
}
```
