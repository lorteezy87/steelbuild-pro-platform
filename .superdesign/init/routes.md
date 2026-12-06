# Routes

Config-based routing with wouter in `client/src/App.tsx`. All routes render inside `AppShell`.

| URL | Component |
| --- | --- |
| `/` | `client/src/pages/Portfolio.tsx` |
| `/getting-started` | `client/src/pages/GettingStarted.tsx` |
| `/my-work` | `client/src/pages/MyWork.tsx` |
| `/notes` | `client/src/pages/Notes.tsx` |
| `/jobs` | `client/src/pages/Jobs.tsx` |
| `/jobs/:id` | see App.tsx |
| `/jobs/:id/:tab` | see App.tsx |
| `/jobs/:id/:tab/:a` | see App.tsx |
| `/jobs/:id/:tab/:a/:b` | see App.tsx |
| `/logs` | `client/src/pages/LogsIndex.tsx` |
| `/logs/:appKey` | `client/src/pages/LogsIndex.tsx` |
| `/logs/:appKey/:itemId` | `client/src/pages/LogsIndex.tsx` |
| `/bids` | `client/src/pages/Bids.tsx` |
| `/bids/:id` | `client/src/pages/Bids.tsx` |
| `/resources` | `client/src/pages/Resources.tsx` |
| `/lookahead` | `client/src/pages/Lookahead.tsx` |
| `/equipment` | `client/src/pages/Equipment.tsx` |
| `/tools` | `client/src/pages/Tools.tsx` |
| `/tools/calculator` | `client/src/pages/tools/Calculator.tsx` |
| `/tools/weight` | `client/src/pages/tools/Weight.tsx` |
| `/tools/lift-planner` | `client/src/pages/tools/LiftPlanner.tsx` |
| `/timesheet` | `client/src/pages/Timesheet.tsx` |
| `/expenses` | `client/src/pages/Expenses.tsx` |
| `/approvals` | `client/src/pages/Approvals.tsx` |
| `/reports` | `client/src/pages/Reports.tsx` |
| `/reports/new` | `client/src/pages/ReportEditor.tsx` |
| `/reports/templates` | `client/src/pages/ReportTemplates.tsx` |
| `/reports/snapshots/:id` | `client/src/pages/ReportSnapshot.tsx` |
| `/reports/:id` | `client/src/pages/ReportEditor.tsx` |
| `/dashboards` | `client/src/pages/Dashboards.tsx` |
| `/dashboards/templates` | `client/src/pages/DashboardTemplates.tsx` |
| `/dashboards/:id` | `client/src/pages/DashboardView.tsx` |
| `/admin` | `client/src/pages/admin/AdminLayout.tsx` |
| `/admin/:section` | `client/src/pages/admin/AdminLayout.tsx` |
| `/api-docs` | `client/src/pages/ApiDocs.tsx` |
| `/account` | `client/src/pages/Account.tsx` |
| `/settings` | `client/src/pages/Settings.tsx` |
| `/404` | `client/src/NotFound.tsx` |
| `/print/:kind/:id` | see App.tsx |

## Job tabs (`/jobs/:id/:tab`, inside `JobLayout`)

| Tab key | Label | Component |
| --- | --- | --- |
| `overview` | Overview | `client/src/pages/job/Overview.tsx` |
| `schedule` | Schedule | `client/src/pages/job/Schedule.tsx` |
| `lookahead` | Look-ahead | `client/src/pages/job/Lookahead.tsx` |
| `tasks` | Sequences & Tasks | `client/src/pages/job/Tasks.tsx` |
| `readiness` | Readiness | `client/src/pages/job/Readiness.tsx` |
| `board` | Board | `client/src/pages/job/Board.tsx` |
| `deliveries` | Deliveries | `client/src/pages/job/Deliveries.tsx` |
| `daily` | Daily Reports | `client/src/pages/job/DailyReports.tsx` |
| `notes` | Notes | `client/src/pages/job/Notes.tsx` |
| `logs` | Logs | `client/src/pages/job/Logs.tsx` |
| `drawings` | Drawings | `client/src/pages/job/Drawings.tsx` |
| `model` | Model | `client/src/pages/job/Model.tsx` |
| `lifts` | Lift plans | `client/src/pages/job/Lifts.tsx` |
| `financials` | Financials | `client/src/pages/job/Financials.tsx` |
| `documents` | Documents | `client/src/pages/job/Documents.tsx` |
| `baselines` | Baselines | `client/src/pages/job/Baselines.tsx` |
| `team` | Team | `client/src/pages/job/Team.tsx` |
| `activity` | Activity | `client/src/pages/job/Activity.tsx` |

## Key pages

- `/` Portfolio: erection control room, KPI tiles, job health matrix, exceptions.
- `/jobs/:id/schedule` Schedule: split view. Left = WBS grid (sequences, tasks, milestones with inline editing, assignment, readiness chips). Right = Gantt timeline with bars, dependency links, today line, baseline bars. Toolbar above with zoom, filters, critical path, baseline, add task, undo/redo, fullscreen.
- `/jobs/:id/tasks` Sequences & Tasks: table of the same WBS.
- `/jobs/:id/readiness` Release readiness: go/no-go checklist per sequence.
- `/jobs/:id/lookahead` Look-ahead: three-week plan.

### `client/src/App.tsx`

```tsx
import { useAuth } from "@/_core/hooks/useAuth";
import { Loading } from "@/components/ks/Layout";
import { AppShell } from "@/components/shell/AppShell";
import { AccessBlocked, SignIn } from "@/components/shell/SignIn";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PrefsProvider } from "@/lib/prefs";
import { PreferencesRuntime } from "@/features/settings/Runtime";
import { trpc } from "@/lib/trpc";
import NotFound from "@/pages/NotFound";
import { lazy, Suspense } from "react";
import { Route, Switch, useLocation } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import FieldOffline from "./features/offline/FieldOffline";
import { ThemeProvider } from "./contexts/ThemeContext";

const GettingStarted = lazy(() => import("./pages/GettingStarted"));
const Join = lazy(() => import("./pages/Join"));
const Portfolio = lazy(() => import("./pages/Portfolio"));
const MyWork = lazy(() => import("./pages/MyWork"));
const NotesPage = lazy(() => import("./pages/Notes"));
const Jobs = lazy(() => import("./pages/Jobs"));
const JobLayout = lazy(() => import("./pages/job/JobLayout"));
const LogsIndex = lazy(() => import("./pages/LogsIndex"));
const Bids = lazy(() => import("./pages/Bids"));
const Resources = lazy(() => import("./pages/Resources"));
const Timesheet = lazy(() => import("./pages/Timesheet"));
const Expenses = lazy(() => import("./pages/Expenses"));
const Approvals = lazy(() => import("./pages/Approvals"));
const Reports = lazy(() => import("./pages/Reports"));
const ReportEditor = lazy(() => import("./pages/ReportEditor"));
const Dashboards = lazy(() => import("./pages/Dashboards"));
const DashboardView = lazy(() => import("./pages/DashboardView"));
const AdminLayout = lazy(() => import("./pages/admin/AdminLayout"));
const ApiDocs = lazy(() => import("./pages/ApiDocs"));
const Account = lazy(() => import("./pages/Account"));
const Settings = lazy(() => import("./pages/Settings"));
const Lookahead = lazy(() => import("./pages/Lookahead"));
const Equipment = lazy(() => import("./pages/Equipment"));
const Tools = lazy(() => import("./pages/Tools"));
const ToolCalculator = lazy(() => import("./pages/tools/Calculator"));
const ToolWeight = lazy(() => import("./pages/tools/Weight"));
const ToolLiftPlanner = lazy(() => import("./pages/tools/LiftPlanner"));
const DashboardTemplates = lazy(() => import("./pages/DashboardTemplates"));
const ReportTemplates = lazy(() => import("./pages/ReportTemplates"));
const ReportSnapshot = lazy(() => import("./pages/ReportSnapshot"));
const Print = lazy(() => import("./pages/Print"));

function Routes() {
  return (
    <Suspense fallback={<Loading />}>
      <Switch>
        <Route path="/" component={Portfolio} />
        <Route path="/getting-started" component={GettingStarted} />
        <Route path="/my-work" component={MyWork} />
        <Route path="/notes" component={NotesPage} />
        <Route path="/jobs" component={Jobs} />
        <Route path="/jobs/:id">{p => <JobLayout params={p} />}</Route>
        <Route path="/jobs/:id/:tab">{p => <JobLayout params={p} />}</Route>
        <Route path="/jobs/:id/:tab/:a">{p => <JobLayout params={p} />}</Route>
        <Route path="/jobs/:id/:tab/:a/:b">
          {p => <JobLayout params={p} />}
        </Route>
        <Route path="/logs" component={LogsIndex} />
        <Route path="/logs/:appKey" component={LogsIndex} />
        <Route path="/logs/:appKey/:itemId" component={LogsIndex} />
        <Route path="/bids" component={Bids} />
        <Route path="/bids/:id" component={Bids} />
        <Route path="/resources" component={Resources} />
        <Route path="/lookahead" component={Lookahead} />
        <Route path="/equipment" component={Equipment} />
        <Route path="/tools" component={Tools} />
        <Route path="/tools/calculator" component={ToolCalculator} />
        <Route path="/tools/weight" component={ToolWeight} />
        <Route path="/tools/lift-planner" component={ToolLiftPlanner} />
        <Route path="/timesheet" component={Timesheet} />
        <Route path="/expenses" component={Expenses} />
        <Route path="/approvals" component={Approvals} />
        <Route path="/reports" component={Reports} />
        <Route path="/reports/new" component={ReportEditor} />
        <Route path="/reports/templates" component={ReportTemplates} />
        <Route path="/reports/snapshots/:id" component={ReportSnapshot} />
        <Route path="/reports/:id" component={ReportEditor} />
        <Route path="/dashboards" component={Dashboards} />
        <Route path="/dashboards/templates" component={DashboardTemplates} />
        <Route path="/dashboards/:id" component={DashboardView} />
        <Route path="/admin" component={AdminLayout} />
        <Route path="/admin/:section" component={AdminLayout} />
        <Route path="/api-docs" component={ApiDocs} />
        <Route path="/account" component={Account} />
        <Route path="/settings" component={Settings} />
        <Route path="/404" component={NotFound} />
        <Route component={NotFound} />
      </Switch>
    </Suspense>
  );
}

function Gate() {
  const { user, loading, logout } = useAuth();
  const [location] = useLocation();
  const ref = trpc.ref.all.useQuery(undefined, {
    enabled: !!user,
    staleTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  if (loading)
    return <Loading label="Starting SteelBuild Pro…" className="h-dvh" />;
  if (!user) return <SignIn />;
  if (ref.error) {
    const code = (ref.error.data as { code?: string } | undefined)?.code;
    if (code === "FORBIDDEN")
      return (
        <AccessBlocked message={ref.error.message} onSignOut={() => logout()} />
      );
  }
  if (ref.isLoading)
    return <Loading label="Loading your jobs…" className="h-dvh" />;
  // Printable documents render without the app shell (see pages/Print.tsx).
  if (location.startsWith("/print/"))
    return (
      <PrefsProvider userId={user.id}>
        <Suspense fallback={<Loading className="h-dvh" />}>
          <Switch>
            <Route path="/print/:kind/:id">{p => <Print params={p} />}</Route>
            <Route component={NotFound} />
          </Switch>
        </Suspense>
      </PrefsProvider>
    );
  return (
    <PrefsProvider userId={user.id}>
      <PreferencesRuntime />
      <AppShell>
        <Routes />
      </AppShell>
    </PrefsProvider>
  );
}

function App() {
  const [location] = useLocation();
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="light" switchable>
        <TooltipProvider delayDuration={250}>
          <Toaster position="bottom-right" />
          {location === "/join" ? (
            <Suspense fallback={<Loading />}>
              <Join />
            </Suspense>
          ) : location === "/field-offline" ? (
            <FieldOffline />
          ) : (
            <Gate />
          )}
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
```
