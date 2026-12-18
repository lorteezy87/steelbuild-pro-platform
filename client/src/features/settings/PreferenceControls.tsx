import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/ks/Layout";
import { useRefData } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import { ProcoreConnection } from "@/features/procore/ProcoreConnection";
import { Connections } from "@/features/connect/Connections";
import { DeviceAlerts } from "./DeviceAlerts";
import { CalendarPreview } from "./CalendarPreview";
import {
  displayWeekStart,
  fmtDate,
  fmtDateTime,
  fmtLength,
  fmtMoney,
  fmtTons,
} from "@/lib/format";
import {
  NOTIFY_EVENTS,
  type Prefs,
  type PrefsPatch,
  type PrefsSection,
} from "@shared/prefs";

export const MENU_ITEMS = [
  ["/", "Portfolio"],
  ["/my-work", "My Work"],
  ["/jobs", "Jobs"],
  ["/agents", "Agents"],
  ["/lookahead", "Look-ahead"],
  ["/logs", "Logs"],
  ["/bids", "Bids"],
  ["/resources", "Resources"],
  ["/equipment", "Equipment"],
  ["/tools", "Tools"],
  ["/timesheet", "Timesheet"],
  ["/expenses", "Expenses"],
  ["/approvals", "Approvals"],
  ["/reports", "Reports"],
  ["/dashboards", "Dashboards"],
  ["/settings", "Settings"],
  ["/admin", "Admin"],
  ["/api-docs", "API"],
] as const;
export function useMenuChoices(company = false) {
  const { ref, canGlobal, isAdmin } = useRefData();
  const full =
    isAdmin || ["full", "team_member"].includes(ref?.me.accessType ?? "");
  return MENU_ITEMS.filter(
    ([href]) =>
      company ||
      (href === "/admin"
        ? isAdmin
        : href === "/bids"
          ? full && canGlobal("bid.manage")
          : href === "/resources"
            ? full && (canGlobal("resource.view") || ref?.me.managesProjects)
            : [
                "/settings",
                "/api-docs",
                "/timesheet",
                "/expenses",
                "/tools",
              ].includes(href) ||
              full ||
              (href === "/logs" && ref?.me.accessType === "app_only"))
  );
}
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
export function PreferenceControls({
  prefs,
  defaults,
  onChange,
  onReset,
  saving,
  company = false,
}: {
  prefs: Prefs;
  defaults: Prefs;
  onChange: (patch: PrefsPatch) => void;
  onReset: (section: PrefsSection) => void;
  saving?: boolean;
  company?: boolean;
}) {
  const choices = trpc.prefs.homeChoices.useQuery(undefined, {
    staleTime: 60_000,
  });
  const menu = useMenuChoices(company);
  const emailStatus = trpc.prefs.emailStatus.useQuery(undefined, {
    staleTime: 300_000,
  });
  const [jobId, setJobId] = useState("");
  const [zoneError, setZoneError] = useState("");
  const order = [
    ...new Set([
      ...prefs.home.navOrder.filter(h => menu.some(([href]) => href === h)),
      ...menu.map(([href]) => href),
    ]),
  ];
  const label = (href: string) => menu.find(([h]) => h === href)?.[1] ?? href;
  const reset = (section: PrefsSection) => (
    <Button
      variant="ghost"
      size="sm"
      disabled={saving}
      onClick={() => onReset(section)}
    >
      {company ? "Reset to built-in defaults" : "Reset to company defaults"}
    </Button>
  );
  const field = (
    title: string,
    value: unknown,
    base: unknown,
    control: ReactNode,
    note?: string
  ) => (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
        {title}
        {!same(value, base) && (
          <span className="text-xs font-normal text-[var(--ks-accent-ink)]">
            {company ? "Company default" : "Different from company"}
          </span>
        )}
      </div>
      {control}
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </div>
  );
  const select = (
    title: string,
    value: string,
    options: readonly (readonly [string, string])[],
    change: (value: string) => void
  ) => (
    <select
      aria-label={title}
      className="ks-pref-select"
      value={value}
      onChange={e => change(e.target.value)}
    >
      {options.map(([v, text]) => (
        <option key={v} value={v}>
          {text}
        </option>
      ))}
    </select>
  );
  const check = (
    title: string,
    value: boolean,
    change: (value: boolean) => void
  ) => (
    <label className="ks-pref-check">
      <input
        type="checkbox"
        checked={value}
        onChange={e => change(e.target.checked)}
      />
      <span>{title}</span>
    </label>
  );
  const a = prefs.appearance,
    f = prefs.formats,
    n = prefs.notifications;
  const da = defaults.appearance,
    df = defaults.formats,
    dn = defaults.notifications;
  const appearance = (
    <Panel
      title="Appearance"
      actions={reset("appearance")}
      bodyClassName="grid gap-5 p-5 sm:grid-cols-2 lg:grid-cols-3"
    >
      {field(
        "Theme",
        a.theme,
        da.theme,
        select(
          "Theme",
          a.theme,
          [
            ["light", "Light"],
            ["dark", "Dark"],
            ["system", "Follow device"],
          ],
          v => onChange({ appearance: { theme: v as typeof a.theme } })
        )
      )}
      {field(
        "Text size",
        a.textSize,
        da.textSize,
        select(
          "Text size",
          a.textSize,
          [
            ["s", "S · smaller"],
            ["m", "M · standard"],
            ["l", "L · larger"],
            ["xl", "XL · largest"],
          ],
          v => onChange({ appearance: { textSize: v as typeof a.textSize } })
        ),
        "Scales interface text without zooming drawing coordinates."
      )}
      {field(
        "Density",
        a.density,
        da.density,
        select(
          "Density",
          a.density,
          [
            ["comfortable", "Comfortable"],
            ["compact", "Compact"],
          ],
          v => onChange({ appearance: { density: v as typeof a.density } })
        )
      )}
      {field(
        "Contrast",
        a.highContrast,
        da.highContrast,
        check("High contrast", a.highContrast, highContrast =>
          onChange({ appearance: { highContrast } })
        )
      )}
      {field(
        "Motion",
        a.reduceMotion,
        da.reduceMotion,
        check("Reduce motion", a.reduceMotion, reduceMotion =>
          onChange({ appearance: { reduceMotion } })
        ),
        "Your device's reduced-motion setting is always respected."
      )}
      {field(
        "Default 3D quality",
        a.modelQuality,
        da.modelQuality,
        select(
          "Default 3D quality",
          a.modelQuality,
          [
            ["auto", "Auto · adaptive"],
            ["high", "High"],
            ["balanced", "Balanced"],
            ["low", "Low"],
          ],
          v =>
            onChange({
              appearance: { modelQuality: v as typeof a.modelQuality },
            })
        ),
        "Applies the next time a 3D model opens. Adaptive motion rendering remains enabled."
      )}
    </Panel>
  );
  const homeOptions: [string, string][] = [
    ["/", "Portfolio"],
    ["/field", "Today (field)"],
    ["/my-work", "My Work"],
    ...(choices.data?.dashboards ?? []).map(
      b => [`/dashboards/${b.id}`, `Dashboard · ${b.name}`] as [string, string]
    ),
    ...(choices.data?.jobs ?? []).map(
      j => [`/jobs/${j.id}`, `Job · ${j.code} · ${j.name}`] as [string, string]
    ),
  ];
  if (!homeOptions.some(([v]) => v === prefs.home.startPage))
    homeOptions.push([
      prefs.home.startPage,
      `${prefs.home.startPage} (unavailable or not a home destination)`,
    ]);
  const navMove = (index: number, by: number) => {
    const next = [...order];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    onChange({ home: { navOrder: next } });
  };
  const pinned = prefs.home.pinnedJobIds;
  const shortcuts = prefs.home.phoneShortcuts.length
    ? prefs.home.phoneShortcuts
    : ["/my-work", "/jobs", "/timesheet", "/approvals"].filter(h =>
        menu.some(([p]) => h === p)
      );
  const home = (
    <Panel
      title="Home & menu"
      actions={reset("home")}
      bodyClassName="space-y-6 p-5"
    >
      <div className="max-w-xl">
        {field(
          "Start page",
          prefs.home.startPage,
          defaults.home.startPage,
          select("Start page", prefs.home.startPage, homeOptions, startPage =>
            onChange({ home: { startPage } })
          ),
          "Used only on your first visit to Portfolio in this browser session. Later Portfolio clicks stay on Portfolio. Unavailable destinations are ignored."
        )}
      </div>
      {!company && (
        <div className="space-y-3">
          <h3 className="font-semibold">Pinned jobs · {pinned.length} / 12</h3>
          <p className="text-xs text-muted-foreground">
            Pinned jobs appear above the menu and first in global search. Only
            jobs you can access are shown.
          </p>
          <div className="flex max-w-xl gap-2">
            <select
              aria-label="Job to pin"
              className="ks-pref-select min-w-0 flex-1"
              value={jobId}
              onChange={e => setJobId(e.target.value)}
            >
              <option value="">Choose a job…</option>
              {choices.data?.jobs
                .filter(j => !pinned.includes(j.id))
                .map(j => (
                  <option key={j.id} value={j.id}>
                    {j.code} · {j.name}
                  </option>
                ))}
            </select>
            <Button
              variant="outline"
              disabled={!jobId || pinned.length >= 12}
              onClick={() => {
                onChange({
                  home: { pinnedJobIds: [...pinned, Number(jobId)] },
                });
                setJobId("");
              }}
            >
              Pin job
            </Button>
          </div>
          <div className="space-y-1">
            {pinned.map((id, i) => {
              const j = choices.data?.jobs.find(j => j.id === id);
              return (
                <div
                  key={id}
                  className="flex flex-wrap items-center gap-2 rounded border border-[var(--ks-rule)] p-2"
                >
                  <span className="min-w-0 flex-1 text-sm">
                    {j
                      ? `${j.code} · ${j.name}`
                      : `Job ${id} · no longer available`}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Move pinned job ${id} up`}
                    disabled={i === 0}
                    onClick={() => {
                      const ids = [...pinned];
                      [ids[i], ids[i - 1]] = [ids[i - 1], ids[i]];
                      onChange({ home: { pinnedJobIds: ids } });
                    }}
                  >
                    Up
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      onChange({
                        home: { pinnedJobIds: pinned.filter(x => x !== id) },
                      })
                    }
                  >
                    Unpin
                  </Button>
                </div>
              );
            })}
          </div>
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-2">
          {field(
            "Side-menu order & visibility",
            { order: prefs.home.navOrder, hidden: prefs.home.navHidden },
            { order: defaults.home.navOrder, hidden: defaults.home.navHidden },
            <div className="space-y-1">
              {order.map((href, i) => (
                <div
                  key={href}
                  className="flex items-center gap-1 rounded border border-[var(--ks-rule)] px-2"
                >
                  <span className="min-w-0 flex-1 text-sm">{label(href)}</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={i === 0}
                    aria-label={`Move ${label(href)} up`}
                    onClick={() => navMove(i, -1)}
                  >
                    Up
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={i === order.length - 1}
                    aria-label={`Move ${label(href)} down`}
                    onClick={() => navMove(i, 1)}
                  >
                    Down
                  </Button>
                  <label className="ks-pref-check text-xs">
                    <input
                      type="checkbox"
                      aria-label={`Show ${label(href)}`}
                      disabled={href === "/settings" || href === "/admin"}
                      checked={
                        href === "/settings" ||
                        href === "/admin" ||
                        !prefs.home.navHidden.includes(href)
                      }
                      onChange={e =>
                        onChange({
                          home: {
                            navHidden: e.target.checked
                              ? prefs.home.navHidden.filter(h => h !== href)
                              : [...prefs.home.navHidden, href],
                          },
                        })
                      }
                    />
                    Show
                  </label>
                </div>
              ))}
            </div>,
            "Settings and Admin are always available. Access permissions still control which items each user sees."
          )}
        </div>
        <div className="space-y-3">
          {field(
            "Phone bottom-bar shortcuts",
            prefs.home.phoneShortcuts,
            defaults.home.phoneShortcuts,
            <div className="space-y-3">
              {Array.from({ length: 4 }, (_, i) => (
                <div key={i}>
                  <label className="mb-1 block text-xs text-muted-foreground">
                    Shortcut {i + 1}
                  </label>
                  {select(
                    `Shortcut ${i + 1}`,
                    shortcuts[i] ?? "",
                    [["", "Use next available destination"], ...menu],
                    href => {
                      const next = Array.from(
                        { length: 4 },
                        (_, k) => shortcuts[k] ?? ""
                      );
                      next[i] = href;
                      onChange({
                        home: {
                          phoneShortcuts: [...new Set(next.filter(Boolean))],
                        },
                      });
                    }
                  )}
                </div>
              ))}
            </div>,
            "Choose four distinct destinations. Menu is always the fifth button; missing shortcuts use available destinations."
          )}
        </div>
      </div>
    </Panel>
  );
  const formats = (
    <Panel
      title="Formats"
      actions={reset("formats")}
      bodyClassName="space-y-5 p-5"
    >
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {field(
          "Date format",
          f.dateFormat,
          df.dateFormat,
          select(
            "Date format",
            f.dateFormat,
            [
              ["auto", "Automatic · Nov 5"],
              ["mdy", "MM/DD/YYYY"],
              ["iso", "YYYY-MM-DD"],
              ["dmy", "DD Mon YYYY"],
            ],
            v => onChange({ formats: { dateFormat: v as typeof f.dateFormat } })
          )
        )}
        {field(
          "Timestamp time zone",
          f.timeZone,
          df.timeZone,
          <Input
            key={f.timeZone}
            aria-label="Timestamp time zone"
            defaultValue={f.timeZone}
            placeholder="Device time zone"
            maxLength={64}
            onBlur={e => {
              const timeZone = e.target.value.trim();
              try {
                if (timeZone) new Intl.DateTimeFormat("en-US", { timeZone });
                setZoneError("");
                if (timeZone !== f.timeZone)
                  onChange({ formats: { timeZone } });
              } catch {
                setZoneError("Enter an IANA zone, e.g. America/Phoenix.");
              }
            }}
          />,
          zoneError ||
            "Blank = device. Plain job dates never shift with time zone."
        )}
        {field(
          "Calendar week starts",
          f.weekStart,
          df.weekStart,
          select(
            "Calendar week starts",
            f.weekStart,
            [
              ["sun", "Sunday"],
              ["mon", "Monday"],
            ],
            v => onChange({ formats: { weekStart: v as typeof f.weekStart } })
          ),
          "Display grouping/calendars only. Timesheet storage and payroll weeks always start Monday."
        )}
        {field(
          "Weight",
          f.weight,
          df.weight,
          select(
            "Weight",
            f.weight,
            [
              ["tons", "US short tons"],
              ["lbs", "Pounds (lb)"],
              ["tonnes", "Metric tonnes (t)"],
            ],
            v => onChange({ formats: { weight: v as typeof f.weight } })
          )
        )}
        {field(
          "Length",
          f.length,
          df.length,
          select(
            "Length",
            f.length,
            [
              ["ftin", "Feet–inches · nearest 1/16 inch"],
              ["ft", "Decimal feet"],
              ["mm", "Millimetres"],
            ],
            v => onChange({ formats: { length: v as typeof f.length } })
          )
        )}
        {field(
          "Money",
          f.money,
          df.money,
          select(
            "Money",
            f.money,
            [
              ["full", "Full dollars"],
              ["k", "Thousands ($K)"],
            ],
            v => onChange({ formats: { money: v as typeof f.money } })
          )
        )}
        {field(
          "Language",
          f.language,
          df.language,
          select(
            "Language",
            f.language,
            [
              ["en", "English"],
              ["es", "Español (field screens)"],
            ],
            v => onChange({ formats: { language: v as typeof f.language } })
          )
        )}
      </div>
      {!company && (
        <div className="rounded border border-[var(--ks-rule)] bg-[var(--ks-surface)] p-3 text-sm">
          <span className="font-medium">Display preview</span>
          <div className="num mt-1 flex flex-wrap gap-x-5 gap-y-1">
            <span>{fmtDate("2026-11-05")}</span>
            <span>{fmtDateTime("2026-11-05T17:00:00Z")}</span>
            <span>{fmtTons(1)}</span>
            <span>{fmtLength(12 + 6.5 / 12)}</span>
            <span>{fmtMoney(1250000)}</span>
            <span>
              Calendar week of {fmtDate(displayWeekStart("2026-11-05"))}
            </span>
          </div>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Display only. Numeric entry, saved quantities, CSV and Excel exports
        retain their original units and raw values.
      </p>
      {!company && <CalendarPreview />}
    </Panel>
  );
  const notifications = (
    <Panel
      title="Notifications"
      actions={reset("notifications")}
      bodyClassName="space-y-6 p-5"
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {NOTIFY_EVENTS.map(e => {
          const inApp = n.events[e.key] !== false;
          const email = inApp && n.emailEvents[e.key] !== false;
          return field(
            e.label,
            [inApp, n.emailEvents[e.key] !== false],
            [dn.events[e.key] !== false, dn.emailEvents[e.key] !== false],
            <div className="flex flex-wrap gap-x-4">
              {check("In the app", inApp, on =>
                onChange({ notifications: { events: { [e.key]: on } } })
              )}
              <span className={inApp ? undefined : "opacity-50"}>
                {check("By email", email, on =>
                  onChange({
                    notifications: {
                      // Email is a copy of the in-app notice, so turning email on turns that on too.
                      ...(on && !inApp ? { events: { [e.key]: true } } : {}),
                      emailEvents: { [e.key]: on },
                    },
                  })
                )}
              </span>
            </div>
          );
        })}
      </div>
      <div className="grid gap-6 sm:grid-cols-2">
        <div className="space-y-3">
          {field(
            "Quiet hours",
            n.quietHours,
            dn.quietHours,
            check("Enable quiet hours", n.quietHours.enabled, enabled =>
              onChange({
                notifications: { quietHours: { ...n.quietHours, enabled } },
              })
            ),
            "Notifications still collect and the list stays available; the bell badge stops animating. Save results and error messages still appear."
          )}
          <div className="flex flex-wrap gap-3">
            {(["start", "end"] as const).map(key => (
              <label key={key} className="text-xs">
                {key === "start" ? "From" : "Until"}
                <Input
                  aria-label={`Quiet hours ${key}`}
                  type="time"
                  value={n.quietHours[key]}
                  onChange={e => {
                    if (e.target.value)
                      onChange({
                        notifications: {
                          quietHours: {
                            ...n.quietHours,
                            [key]: e.target.value,
                          },
                        },
                      });
                  }}
                />
              </label>
            ))}
          </div>
        </div>
        <div className="space-y-3">
          {field(
            "Daily in-app digest",
            n.digest,
            dn.digest,
            check("Send my daily digest", n.digest.enabled, enabled =>
              onChange({ notifications: { digest: { ...n.digest, enabled } } })
            ),
            "Previous 24 hours of unread updates, once daily. Uses your timestamp zone, or the company zone when blank."
          )}
          {field(
            "Digest by email",
            n.emailDigest,
            dn.emailDigest,
            check("Also email my daily digest", n.emailDigest, on =>
              onChange({
                notifications: {
                  emailDigest: on,
                  ...(on && !n.digest.enabled
                    ? { digest: { ...n.digest, enabled: true } }
                    : {}),
                },
              })
            )
          )}
          {select(
            "Digest hour",
            String(n.digest.hour),
            Array.from(
              { length: 24 },
              (_, h) =>
                [String(h), `${String(h).padStart(2, "0")}:00`] as [
                  string,
                  string,
                ]
            ),
            v =>
              onChange({
                notifications: { digest: { ...n.digest, hour: Number(v) } },
              })
          )}
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        {emailStatus.data?.available === false
          ? "Email is not set up for this company yet. These choices are saved and take effect once it is."
          : company
            ? "Email goes to each person's address on their user profile. Every email has a link to stop that kind, and people can change these for themselves."
            : "Email goes to the address on your user profile. Every email has a link to stop that kind."}
      </p>
    </Panel>
  );
  return (
    <div className="space-y-5">
      {appearance}
      {home}
      {formats}
      {!company && <DeviceAlerts />}
      {!company && <ProcoreConnection />}
      {!company && <Connections />}
      {notifications}
    </div>
  );
}
