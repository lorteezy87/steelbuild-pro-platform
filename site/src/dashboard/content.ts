import type { IconName } from "./icons";

// Every piece of copy and data on the dashboard: one example steel erection job. The job, the people and the numbers
// are invented, as on the server-rendered front page. Numbers that count up are given as values plus how they're
// written.

export const PRODUCT = "SteelBuild Pro";

export const TOP_BAR = {
  day: "Monday",
  date: "7 December",
  time: "06:45", // the clock rolls to `nextTime` in stop 5
  nextTime: "06:46",
  user: "Dana Kerr",
  focus: "Field view",
  today: "Today",
  week: "This week",
};

export const SIDEBAR = {
  title: ["Riverside", "Plant 4"],
  search: "Search the job",
  // the active pill travels Overview → Schedule → Drawings (stop 3); rows past the third have a "+" button
  nav: [
    { icon: "home", label: "Overview" },
    { icon: "schedule", label: "Schedule" },
    { icon: "drawings", label: "Drawings" },
    { icon: "deliveries", label: "Deliveries" },
    { icon: "lifts", label: "Lift plans" },
    { icon: "dailies", label: "Daily reports" },
  ] as const satisfies readonly { icon: IconName; label: string }[],
  target: { label: "Billed to date", value: "$1.38M", of: "/ $2.1M", fillPercent: 66 },
};

// The gauge: the share of activities in the next three weeks with nothing in the way. The arc's end at 68.4% falls in
// a gap of the 57-tick ring (src/lib/charts.ts); check that before changing it.
export const WIN_RATE = {
  title: "Look-ahead ready",
  period: "Next 3 weeks",
  value: 68.4, // %: the arc fills to this share of the ring
  caption: "Activities with nothing in the way",
};

export const KPIS = {
  link: "Deliveries",
  touchpoints: { value: 38.5, unit: "t", label: "Steel received this week" },
  health: { value: 94.2, unit: "%", label: "Loads on time" },
  reply: { value: 2.4, unit: "d", label: "Avg. RFI answer" },
};

export const REVENUE = {
  title: "Pay applications",
  total: "$1.38M",
  change: "+$214k",
  ranges: ["1M", "6M", "1Y"],
  activeRange: 1,
  months: ["Jun", "Jul", "Aug", "Sep", "Oct", "Nov"],
  values: [44, 52, 61, 70, 79, 92], // billed to date, on a 40 – 100 scale
};

export const INSIGHTS = {
  title: "Assistant",
  // words between *stars* are bold and white; each word resolves from blur in turn (stop 4)
  text: "Sequence 3 is *held* by *RFI* *014.* Load 7 lands *2* *days* *after* sequence 4 needs it on site.",
  analyzing: "Checking 142 activities",
  updated: "Checked just now",
};

export type DealStatus = "track" | "risk";
export const DEALS = {
  title: "Erection sequences",
  count: "4 of 9",
  rows: [
    { name: "Sequence 2", stage: "Erecting", value: "112 t", status: "track" },
    { name: "Sequence 3", stage: "RFI 014 open", value: "96 t", status: "risk" },
    { name: "Sequence 4", stage: "Load 7 late", value: "88 t", status: "risk" },
    { name: "Sequence 5", stage: "Drawings released", value: "74 t", status: "track" },
  ] as const satisfies readonly { name: string; stage: string; value: string; status: DealStatus }[],
  statusLabel: { track: "On track", risk: "Held" } satisfies Record<DealStatus, string>,
};

export const CHANNELS = {
  title: "Crew hours this week",
  lead: { value: 64, unit: "%", label: "raising gang" }, // counts up with the bars (stop 6)
  rows: [
    { icon: "crew", label: "Raising gang", share: 0.64 },
    { icon: "wrench", label: "Bolt-up", share: 0.22 },
    { icon: "hardhat", label: "Detailing and safety", share: 0.14 },
  ] as const satisfies readonly { icon: IconName; label: string; share: number }[],
};

/** "Sequence 2" → "S2" */
export const initials = (name: string) =>
  name
    .split(" ")
    .map((w) => w[0])
    .join("");
