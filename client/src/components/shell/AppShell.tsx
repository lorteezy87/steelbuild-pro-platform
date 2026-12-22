import { PlanBanner } from "./PlanBanner";
import { useT } from "@/lib/i18n";
import { SetupWelcome } from "@/features/onboarding/SetupWelcome";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useTheme, type Theme } from "@/contexts/ThemeContext";
import { fmtAgo, initials } from "@/lib/format";
import { isFieldUser, useRefData } from "@/lib/ref";
import { usePrefs } from "@/lib/prefs";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import {
  BarChart3,
  Bell,
  Briefcase,
  Calculator,
  Bot,
  CalendarClock,
  CheckCheck,
  ClipboardList,
  Code2,
  FileStack,
  CalendarRange,
  Forklift,
  Gauge,
  SlidersHorizontal,
  HardHat,
  Sunrise,
  NotebookPen,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Receipt,
  Search,
  Settings2,
  Sun,
  Target,
  Timer,
  UsersRound,
  Users,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { Wordmark } from "../ks/Status";
import { QuickToolsButton } from "@/features/tools/QuickTools";
import { AssistantButton } from "@/features/assistant/AssistantPanel";
import { usePlanModules } from "@/lib/plan";

type NavItem = {
  href: string;
  label: string;
  icon: ReactNode;
  match?: (path: string) => boolean;
  badge?: number;
};

function useNav(customize = true): { section: string; items: NavItem[] }[] {
  const { ref, canGlobal, isAdmin } = useRefData();
  const onPlan = usePlanModules();
  const apiOnPlan = onPlan("integrations");
  const { prefs } = usePrefs();
  const choices = trpc.prefs.homeChoices.useQuery(undefined, {
    enabled: customize && prefs.home.pinnedJobIds.length > 0,
    staleTime: 60_000,
  });
  const approvals = trpc.ref.badges.useQuery(undefined, {
    staleTime: 60_000,
    refetchInterval: 120_000,
    enabled: !!ref,
    retry: false,
  });
  const agents = trpc.agents.home.useQuery(undefined, {
    staleTime: 60_000,
    refetchInterval: 300_000,
    enabled: !!ref && ["full", "team_member"].includes(ref.me.accessType),
    retry: false,
  });
  const agentBadge = agents.data?.needsYou.length ?? 0;
  return useMemo(() => {
    const at = ref?.me.accessType ?? "full";
    const full = at === "full" || at === "team_member";
    const sections: { section: string; items: NavItem[] }[] = [];
    if (full) {
      sections.push({
        section: "Operations",
        items: [
          {
            href: "/field",
            label: "Today",
            icon: <Sunrise className="size-4" />,
          },
          {
            href: "/",
            label: "Portfolio",
            icon: <Gauge className="size-4" />,
            match: p => p === "/",
          },
          {
            href: "/agents",
            label: "Agents",
            icon: <Bot className="size-4" />,
            badge: agentBadge || undefined,
          },
          {
            href: "/my-work",
            label: "My Work",
            icon: <HardHat className="size-4" />,
          },
          {
            href: "/notes",
            label: "Notes",
            icon: <NotebookPen className="size-4" />,
          },
          {
            href: "/jobs",
            label: "Jobs",
            icon: <Briefcase className="size-4" />,
            match: p => p.startsWith("/jobs"),
          },
          {
            href: "/lookahead",
            label: "Look-ahead",
            icon: <CalendarRange className="size-4" />,
            match: p => p.startsWith("/lookahead"),
          },
          {
            href: "/logs",
            label: "Logs",
            icon: <FileStack className="size-4" />,
            match: p => p.startsWith("/logs"),
          },
          ...(canGlobal("bid.manage")
            ? [
                {
                  href: "/bids",
                  label: "Bids",
                  icon: <Target className="size-4" />,
                  match: (p: string) => p.startsWith("/bids"),
                },
              ]
            : []),
          ...(canGlobal("resource.view") || ref?.me.managesProjects
            ? [
                {
                  href: "/resources",
                  label: "Resources",
                  icon: <Users className="size-4" />,
                },
              ]
            : []),
          {
            href: "/equipment",
            label: "Equipment",
            icon: <Forklift className="size-4" />,
            match: p => p.startsWith("/equipment"),
          },
          {
            href: "/tools",
            label: "Tools",
            icon: <Calculator className="size-4" />,
            match: p => p.startsWith("/tools"),
          },
        ],
      });
    } else if (at === "app_only") {
      sections.push({
        section: "Operations",
        items: [
          {
            href: "/logs",
            label: "Logs",
            icon: <FileStack className="size-4" />,
            match: p => p.startsWith("/logs"),
          },
        ],
      });
    }
    const apCount = approvals.data?.total ?? 0;
    sections.push({
      section: "Time & Cost",
      items: [
        {
          href: "/timesheet",
          label: "Timesheet",
          icon: <Timer className="size-4" />,
        },
        ...(ref?.me.entersCrewHours ||
        ref?.me.plansManpower ||
        ref?.me.keepsCerts
          ? [
              {
                href: ref?.me.entersCrewHours
                  ? "/crew"
                  : ref?.me.plansManpower
                    ? "/crew/lookahead"
                    : "/crew/certs",
                label: "Crew & manpower",
                icon: <UsersRound className="size-4" />,
                match: (p: string) => p.startsWith("/crew"),
              },
            ]
          : []),
        {
          href: "/expenses",
          label: "Expenses",
          icon: <Receipt className="size-4" />,
          match: p => p.startsWith("/expenses"),
        },
        // A foreman with nothing to approve never sees an empty Approvals tab.
        ...(full && (ref?.me.approves || apCount > 0)
          ? [
              {
                href: "/approvals",
                label: "Approvals",
                icon: <CheckCheck className="size-4" />,
                badge: apCount || undefined,
              },
            ]
          : []),
      ],
    });
    if (full) {
      sections.push({
        section: "Insight",
        items: [
          {
            href: "/reports",
            label: "Reports",
            icon: <BarChart3 className="size-4" />,
            match: p => p.startsWith("/reports"),
          },
          {
            href: "/dashboards",
            label: "Dashboards",
            icon: <LayoutDashboard className="size-4" />,
            match: p => p.startsWith("/dashboards"),
          },
        ],
      });
    }
    const sys: NavItem[] = [
      {
        href: "/getting-started",
        label: "Getting started",
        icon: <ClipboardList className="size-4" />,
      },
      ...(full
        ? []
        : [
            {
              href: "/tools",
              label: "Tools",
              icon: <Calculator className="size-4" />,
              match: (p: string) => p.startsWith("/tools"),
            },
          ]),
      {
        href: "/settings",
        label: "Settings",
        icon: <SlidersHorizontal className="size-4" />,
        match: p => p.startsWith("/settings"),
      },
    ];
    if (isAdmin)
      sys.push({
        href: "/admin",
        label: "Admin",
        icon: <Settings2 className="size-4" />,
        match: p => p.startsWith("/admin"),
      });
    if (apiOnPlan)
      sys.push({
        href: "/api-docs",
        label: "API",
        icon: <Code2 className="size-4" />,
      });
    sections.push({ section: "System", items: sys });
    if (!customize) return sections;
    const visible = (it: NavItem) =>
      ["/settings", "/admin", "/getting-started"].includes(it.href) ||
      !prefs.home.navHidden.includes(it.href);
    const ordered = prefs.home.navOrder.length
      ? [
          {
            section: "Menu",
            items: sections
              .flatMap(s => s.items)
              .filter(visible)
              .sort((a, b) => {
                const index = (href: string) => {
                  const i = prefs.home.navOrder.indexOf(href);
                  return i < 0 ? 999 : i;
                };
                return index(a.href) - index(b.href);
              }),
          },
        ]
      : sections
          .map(s => ({ ...s, items: s.items.filter(visible) }))
          .filter(s => s.items.length);
    const pinned: NavItem[] = prefs.home.pinnedJobIds.flatMap(id => {
      const job = choices.data?.jobs.find(j => j.id === id);
      return job
        ? [
            {
              href: `/jobs/${id}`,
              label: `${job.code} · ${job.name}`,
              icon: <Briefcase className="size-4" />,
            },
          ]
        : [];
    });
    return pinned.length
      ? [{ section: "Pinned", items: pinned }, ...ordered]
      : ordered;
  }, [
    ref,
    canGlobal,
    isAdmin,
    approvals.data,
    agentBadge,
    prefs.home,
    choices.data,
    customize,
    apiOnPlan,
  ]);
}

function Rail({ onNavigate }: { onNavigate?: () => void }) {
  const [path] = useLocation();
  const nav = useNav();
  const { ref } = useRefData();
  const t = useT();
  return (
    <nav className="flex h-full w-[248px] flex-col bg-[var(--ks-graphite)] text-sidebar-foreground">
      <div className="px-4 pb-4 pt-3">
        <Link
          href="/"
          onClick={onNavigate}
          aria-label="SteelBuild Pro home"
          className="mx-auto block w-fit rounded-md focus-visible:outline-2 focus-visible:outline-[var(--ks-brand)]"
        >
          {/* Sized so the menu, not the badge, gets the height on a small laptop. */}
          <Wordmark width={124} />
        </Link>
        <div className="mt-3 flex items-center gap-2 rounded-md border border-[var(--ks-graphite-3)] bg-[var(--ks-graphite-2)] px-3 py-2">
          <span className="size-1.5 shrink-0 rounded-full bg-[var(--ks-brand)]" />
          <span className="truncate text-[12.5px] font-medium text-sidebar-foreground">
            {ref?.org.name ?? "—"}
          </span>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto px-3 pb-4">
        {nav.map(sec => (
          <div key={sec.section} className="mt-5 first:mt-1">
            <div className="px-2.5 pb-1.5 text-xs font-semibold uppercase tracking-[0.08em] text-[var(--ks-sidebar-muted)]">
              {t(sec.section)}
            </div>
            {sec.items.map(it => {
              const active = isActive(it, path);
              return (
                <Link
                  key={it.href}
                  href={it.href}
                  onClick={onNavigate}
                  className={cn(
                    "relative flex items-center gap-3 rounded-md px-2.5 py-[7px] text-[13.5px] font-medium transition-colors",
                    active
                      ? "bg-[var(--ks-graphite-3)] text-white"
                      : "text-sidebar-foreground hover:bg-[var(--ks-graphite-2)] hover:text-white"
                  )}
                >
                  {active && (
                    <span className="absolute inset-y-1.5 left-0 w-[3px] rounded-full bg-[var(--ks-brand)]" />
                  )}
                  <span
                    className={cn(
                      "[&_svg]:size-[17px]",
                      active
                        ? "text-[var(--ks-brand)]"
                        : "text-[var(--ks-sidebar-muted)]"
                    )}
                  >
                    {it.icon}
                  </span>
                  <span className="min-w-0 truncate" title={t(it.label)}>
                    {t(it.label)}
                  </span>
                  {it.badge ? (
                    <span className="num ml-auto min-w-5 rounded-full bg-[var(--ks-brand)] px-1.5 text-center text-xs font-semibold leading-[18px] text-[var(--ks-graphite)]">
                      {it.badge}
                    </span>
                  ) : null}
                </Link>
              );
            })}
          </div>
        ))}
      </div>
      <div className="border-t border-[var(--ks-graphite-3)] px-5 py-3 text-xs text-[var(--ks-sidebar-muted)]">
        Erection only · Fabrication by others
      </div>
    </nav>
  );
}

const isActive = (it: NavItem, path: string) =>
  it.match
    ? it.match(path)
    : path === it.href || path.startsWith(it.href + "/");

/** Phone bottom bar (below md): the four field destinations + Menu. 56px tall, 48px+ targets. */
function BottomNav({ onMenu }: { onMenu: () => void }) {
  const [path] = useLocation();
  const nav = useNav(false);
  const t = useT();
  const { prefs } = usePrefs();
  const { ref } = useRefData();
  const all = nav.flatMap(s => s.items);
  const pick = (
    prefs.home.phoneShortcuts.length
      ? prefs.home.phoneShortcuts
      : isFieldUser(ref)
        ? ["/field", "/jobs", "/timesheet", "/my-work"]
        : ["/my-work", "/jobs", "/timesheet", "/approvals"]
  )
    .map(h => all.find(i => i.href === h))
    .filter((i): i is NavItem => !!i);
  const items = [
    ...pick,
    ...all.filter(i => !pick.some(p => p.href === i.href)),
  ].slice(0, 4);
  return (
    <nav
      className="grid h-14 shrink-0 border-t border-[var(--ks-rule)] bg-[var(--ks-paper)] md:hidden"
      style={{
        gridTemplateColumns: `repeat(${items.length + 1}, minmax(0,1fr))`,
      }}
    >
      {items.map(it => {
        const active = isActive(it, path);
        return (
          <Link
            key={it.href}
            href={it.href}
            className={cn(
              "relative flex min-h-12 flex-col items-center justify-center gap-0.5 text-xs font-medium",
              active ? "text-[var(--ks-accent-ink)]" : "text-[var(--ks-muted)]"
            )}
          >
            {active && (
              <span className="absolute inset-x-5 top-0 h-[2px] rounded-full bg-[var(--ks-accent-ink)]" />
            )}
            <span className="[&_svg]:size-5">{it.icon}</span>
            {t(it.label)}
            {it.badge ? (
              <span className="num absolute right-[22%] top-1.5 min-w-4 rounded-full bg-[var(--ks-red-fill)] px-1 text-center text-xs leading-4 text-white">
                {it.badge}
              </span>
            ) : null}
          </Link>
        );
      })}
      <button
        type="button"
        onClick={onMenu}
        className="flex min-h-12 flex-col items-center justify-center gap-0.5 text-xs font-medium text-[var(--ks-muted)]"
      >
        <Menu className="size-5" />
        {t("Menu")}
      </button>
    </nav>
  );
}

function GlobalSearch() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [, navigate] = useLocation();
  const { prefs } = usePrefs();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(o => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const jobs = trpc.projects.list.useQuery(
    { search: q || undefined },
    { enabled: open, staleTime: 30_000 }
  );
  const tasks = trpc.tasks.search.useQuery(
    { q, leavesOnly: false },
    { enabled: open && q.length >= 2, staleTime: 30_000 }
  );
  const go = (href: string) => {
    setOpen(false);
    navigate(href);
  };
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Search jobs, sequences, tasks"
        className="flex h-9 w-full max-w-[420px] items-center gap-2 rounded-lg border border-[var(--ks-rule)] bg-[var(--ks-surface)] px-3 text-[13.5px] text-[var(--ks-muted)] transition-colors hover:border-input hover:bg-[var(--ks-paper)] max-sm:size-11 max-sm:shrink-0 max-sm:justify-center max-sm:border-transparent max-sm:bg-transparent max-sm:px-0"
      >
        <Search className="size-4 text-[var(--ks-muted)] max-sm:size-5 max-sm:text-[var(--ks-ink-2)]" />
        {/* On a phone the field has room for "Sear…" only: show the icon alone. */}
        <span className="truncate max-sm:hidden">
          Search jobs, sequences, tasks…
        </span>
        <kbd className="ml-auto hidden rounded border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-1.5 text-xs font-medium text-[var(--ks-muted)] sm:block">
          Ctrl K
        </kbd>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="overflow-hidden p-0" showCloseButton={false}>
          <DialogTitle className="sr-only">Search</DialogTitle>
          <DialogDescription className="sr-only">
            Search jobs and tasks
          </DialogDescription>
          <Command
            shouldFilter={false}
            className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-item]]:px-2 [&_[cmdk-item]]:py-2"
          >
            <CommandInput
              placeholder="Job number, job name, sequence or task…"
              value={q}
              onValueChange={setQ}
            />
            <CommandList>
              <CommandEmpty>No matches.</CommandEmpty>
              {(jobs.data ?? []).length > 0 && (
                <CommandGroup heading="Jobs">
                  {[...(jobs.data ?? [])]
                    .sort((a, b) => {
                      const rank = (id: number) => {
                        const i = prefs.home.pinnedJobIds.indexOf(id);
                        return i < 0 ? 999 : i;
                      };
                      return rank(a.id) - rank(b.id);
                    })
                    .slice(0, 12)
                    .map(j => (
                      <CommandItem
                        key={`j${j.id}`}
                        value={`job-${j.id}`}
                        onSelect={() => go(`/jobs/${j.id}`)}
                      >
                        <span className="num w-16 text-[12px] text-muted-foreground">
                          {j.code}
                        </span>
                        {j.name}
                        {prefs.home.pinnedJobIds.includes(j.id) && (
                          <span className="ml-auto text-xs text-muted-foreground">
                            Pinned
                          </span>
                        )}
                      </CommandItem>
                    ))}
                </CommandGroup>
              )}
              {(tasks.data ?? []).length > 0 && (
                <CommandGroup heading="Sequences & tasks">
                  {(tasks.data ?? []).slice(0, 20).map(t => (
                    <CommandItem
                      key={`t${t.id}`}
                      value={`task-${t.id}`}
                      onSelect={() =>
                        go(`/jobs/${t.projectId}/tasks?task=${t.id}`)
                      }
                    >
                      <span className="num w-16 text-[12px] text-muted-foreground">
                        {t.projectCode}
                      </span>
                      <span className="num mr-2 text-xs text-muted-foreground">
                        {t.wbs}
                      </span>
                      {t.name}
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
            </CommandList>
          </Command>
        </DialogContent>
      </Dialog>
    </>
  );
}

function NotificationsBell() {
  const utils = trpc.useUtils();
  const [open, setOpen] = useState(false);
  const [, navigate] = useLocation();
  const count = trpc.ref.unreadCount.useQuery(undefined, {
    refetchInterval: 60_000,
  });
  const list = trpc.collab.notifications.useQuery(
    { unreadOnly: false, limit: 30 },
    { enabled: open }
  );
  const mark = trpc.collab.markRead.useMutation({
    onSuccess: () => {
      utils.ref.unreadCount.invalidate();
      utils.collab.notifications.invalidate();
    },
  });
  const n = count.data ?? 0;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="relative flex size-9 items-center justify-center rounded-lg text-[var(--ks-ink-2)] hover:bg-[var(--ks-gray-soft)]"
          aria-label="Notifications"
        >
          <Bell className="size-[18px]" />
          {n > 0 && (
            <span
              data-notification-badge
              className="num absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-[var(--ks-red-fill)] px-1 text-center text-xs font-semibold leading-4 text-white ring-2 ring-[var(--ks-paper)]"
            >
              {n > 99 ? "99+" : n}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[380px] overflow-hidden rounded-xl p-0 shadow-[0_12px_32px_rgba(16,24,40,0.12)]"
      >
        <div className="flex items-center justify-between border-b border-[var(--ks-rule-soft)] px-4 py-2.5">
          <div className="ks-section-title">Notifications</div>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-[12px]"
            disabled={!n}
            onClick={() => mark.mutate({})}
          >
            Mark all read
          </Button>
        </div>
        <div className="max-h-[420px] overflow-y-auto">
          {(list.data?.items ?? []).length === 0 && (
            <div className="px-3 py-8 text-center text-[12.5px] text-muted-foreground">
              You're caught up.
            </div>
          )}
          {(list.data?.items ?? []).map(it => (
            <button
              key={it.id}
              type="button"
              className={cn(
                "flex w-full flex-col gap-0.5 border-b border-[var(--ks-rule-soft)] px-4 py-2.5 text-left hover:bg-[var(--ks-surface)]",
                !it.isRead &&
                  "bg-[var(--ks-checked)] shadow-[inset_2px_0_0_var(--ks-accent-ink)]"
              )}
              onClick={() => {
                if (!it.isRead) mark.mutate({ ids: [it.id] });
                setOpen(false);
                if (it.link) navigate(it.link);
              }}
            >
              <div className="flex items-center gap-2">
                <span className="truncate text-[13px] font-semibold">
                  {it.title}
                </span>
                <span className="num ml-auto shrink-0 text-xs text-muted-foreground">
                  {fmtAgo(it.createdAt)}
                </span>
              </div>
              {it.body && (
                <div className="line-clamp-2 text-[12px] text-muted-foreground">
                  {it.body}
                </div>
              )}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function UserMenu() {
  const { user, logout } = useAuth();
  const { ref } = useRefData();
  const { theme, setTheme } = useTheme();
  const { update } = usePrefs();
  const [, navigate] = useLocation();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-[var(--ks-gray-soft)]"
        >
          <span className="flex size-8 items-center justify-center rounded-full bg-primary text-[12px] font-semibold text-white">
            {initials(user?.name)}
          </span>
          <span className="hidden max-w-[160px] truncate text-[13.5px] font-medium text-[var(--ks-ink)] md:block">
            {user?.name}
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel>
          <div className="truncate text-[13px]">{user?.name}</div>
          <div className="truncate text-xs font-normal text-muted-foreground">
            {user?.email}
          </div>
          <div className="label-caps mt-1 capitalize">
            {ref?.me.isAdmin
              ? "Administrator"
              : ref?.me.accessType?.replace("_", " ")}
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => navigate("/account")}>
          <KeyRound className="size-4" /> API tokens & profile
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => navigate("/my-work")}>
          <ClipboardList className="size-4" /> My work
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => navigate("/timesheet")}>
          <CalendarClock className="size-4" /> My timesheet
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
          Appearance
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={theme}
          onValueChange={value => {
            setTheme(value as Theme);
            void update({ appearance: { theme: value as Theme } }).catch(
              () => {}
            );
          }}
        >
          <DropdownMenuRadioItem value="light">
            <Sun className="size-4" /> Light
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark">
            <Moon className="size-4" /> Dark
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="system">
            <Monitor className="size-4" /> System
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => logout()}>
          <LogOut className="size-4" /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ThemeButton() {
  const { theme, resolvedTheme, toggleTheme } = useTheme();
  const { update } = usePrefs();
  const label = `Switch to ${resolvedTheme === "dark" ? "light" : "dark"} theme${theme === "system" ? " (currently following system)" : ""}`;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          onClick={() => {
            const next = resolvedTheme === "dark" ? "light" : "dark";
            toggleTheme();
            void update({ appearance: { theme: next } }).catch(() => {});
          }}
          className="flex size-9 items-center justify-center rounded-lg text-[var(--ks-ink-2)] hover:bg-[var(--ks-gray-soft)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
        >
          {resolvedTheme === "dark" ? (
            <Sun className="size-[18px]" />
          ) : (
            <Moon className="size-[18px]" />
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const onPlan = usePlanModules();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [path] = useLocation();
  useEffect(() => setMobileOpen(false), [path]);
  return (
    <div className="flex h-dvh overflow-hidden bg-background">
      <aside className="hidden shrink-0 lg:block">
        <Rail />
      </aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="h-full shadow-[8px_0_24px_rgba(0,0,0,0.25)]">
            <Rail onNavigate={() => setMobileOpen(false)} />
          </div>
          <button
            type="button"
            className="flex-1 bg-black/40"
            aria-label="Close menu"
            onClick={() => setMobileOpen(false)}
          >
            <X className="ml-2 mt-3 size-5 text-white" />
          </button>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="ks-touch-bar flex h-14 shrink-0 items-center gap-3 border-b border-[var(--ks-rule)] bg-[var(--ks-paper)] px-3 lg:px-6">
          <button
            type="button"
            className="hidden size-10 items-center justify-center md:flex lg:hidden"
            onClick={() => setMobileOpen(true)}
            aria-label="Open menu"
          >
            <Menu className="size-5" />
          </button>
          <Link
            href="/"
            className="shrink-0 md:hidden"
            aria-label="SteelBuild Pro home"
          >
            {/* Cut-out badge: its silver lettering reads on both the white and the dark top bar. */}
            <Wordmark width={66} />
          </Link>
          <GlobalSearch />
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {onPlan("assistant") && <AssistantButton />}
            <QuickToolsButton />
            {/* On a phone the theme is set from the account menu; the bar keeps room for 44px buttons. */}
            <span className="hidden md:contents">
              <ThemeButton />
            </span>
            <Tooltip>
              <TooltipTrigger asChild>
                <span>
                  <NotificationsBell />
                </span>
              </TooltipTrigger>
              <TooltipContent>Notifications</TooltipContent>
            </Tooltip>
            <UserMenu />
          </div>
        </header>
        <main className="ks-touch min-h-0 flex-1 overflow-y-auto">
          <PlanBanner />
          <SetupWelcome />
          {children}
        </main>
        <BottomNav onMenu={() => setMobileOpen(true)} />
      </div>
    </div>
  );
}
