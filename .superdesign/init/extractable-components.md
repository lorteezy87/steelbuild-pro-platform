# Extractable components

## Layout components

## AppShell
- Source: `client/src/components/shell/AppShell.tsx`
- Category: layout
- Description: Left navigation rail plus top bar (search, quick tools, assistant, account menu) that wraps every signed-in page
- Extractable props: activeItem (string, default: "jobs")
- Hardcoded: SteelBuild Pro badge logo, nav item labels and lucide icons, all CSS

## JobHeader
- Source: `client/src/pages/job/JobLayout.tsx`
- Category: layout
- Description: Job title block (breadcrumb, job name, state pill, facts strip: job no., PM, GC, fabricator, tons, schedule, cost, deadline) and the horizontal job tab strip
- Extractable props: activeTab (string, default: "schedule")
- Hardcoded: tab labels, fact labels, all CSS

## Basic components

## PageHeader
- Source: `client/src/components/ks/Layout.tsx`
- Category: basic
- Description: Page title, subtitle and right-aligned actions
- Extractable props: none
- Hardcoded: typography and spacing

## Panel
- Source: `client/src/components/ks/Layout.tsx`
- Category: basic
- Description: Bordered section with a title bar and optional actions
- Extractable props: none
- Hardcoded: all CSS

## Kpi
- Source: `client/src/components/ks/Layout.tsx`
- Category: basic
- Description: KPI tile with tone dot, large tabular figure and sub line
- Extractable props: none
- Hardcoded: all CSS

## Pill
- Source: `client/src/components/ks/Status.tsx`
- Category: basic
- Description: Status pill in green, amber, red, blue, gray, orange, ink or hazard
- Extractable props: none
- Hardcoded: tone classes

## RecordDrawer
- Source: `client/src/components/ks/Controls.tsx`
- Category: basic
- Description: Right slide-over drawer with eyebrow, title, actions, body and footer
- Extractable props: none
- Hardcoded: all CSS
