import { Hints } from "@/components/ks/Hints";
import { ConfirmHost } from "@/components/ks/confirmAction";
import { useAuth } from "@/_core/hooks/useAuth";
import { Loading } from "@/components/ks/Layout";
import { AppShell } from "@/components/shell/AppShell";
import { AccessBlocked, SignIn } from "@/components/shell/SignIn";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PrefsProvider } from "@/lib/prefs";
import { LangScope } from "@/lib/i18n";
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
const Agents = lazy(() => import("./pages/Agents"));
const AgentRules = lazy(() => import("./pages/AgentRules"));
const AgentTuning = lazy(() => import("./pages/AgentTuning"));
const NotesPage = lazy(() => import("./pages/Notes"));
const Jobs = lazy(() => import("./pages/Jobs"));
const JobLayout = lazy(() => import("./pages/job/JobLayout"));
const LogsIndex = lazy(() => import("./pages/LogsIndex"));
const Bids = lazy(() => import("./pages/Bids"));
const Resources = lazy(() => import("./pages/Resources"));
const Crew = lazy(() => import("./pages/Crew"));
const Timesheet = lazy(() => import("./pages/Timesheet"));
const Expenses = lazy(() => import("./pages/Expenses"));
const ExpenseReport = lazy(() => import("./pages/ExpenseReport"));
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
const FieldToday = lazy(() => import("./pages/FieldToday"));
const Equipment = lazy(() => import("./pages/Equipment"));
const Tools = lazy(() => import("./pages/Tools"));
const ToolCalculator = lazy(() => import("./pages/tools/Calculator"));
const ToolWeight = lazy(() => import("./pages/tools/Weight"));
const ToolLiftPlanner = lazy(() => import("./pages/tools/LiftPlanner"));
const DashboardTemplates = lazy(() => import("./pages/DashboardTemplates"));
const ReportTemplates = lazy(() => import("./pages/ReportTemplates"));
const ReportSnapshot = lazy(() => import("./pages/ReportSnapshot"));
const Print = lazy(() => import("./pages/Print"));
const ProcoreConnect = lazy(() => import("./pages/ProcoreConnect"));
const Connect = lazy(() => import("./pages/Connect"));

function Routes() {
  return (
    <Suspense fallback={<Loading />}>
      <Switch>
        <Route path="/" component={Portfolio} />
        <Route path="/getting-started" component={GettingStarted} />
        <Route path="/field" component={FieldToday} />
        <Route path="/my-work" component={MyWork} />
        <Route path="/agents/tuning" component={AgentTuning} />
        <Route path="/agents/rules" component={AgentRules} />
        <Route path="/agents" component={Agents} />
        <Route path="/notes" component={NotesPage} />
        <Route path="/procore/connect" component={ProcoreConnect} />
        <Route path="/connect/:provider">{p => <Connect params={p} />}</Route>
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
        <Route path="/crew">{() => <Crew params={{}} />}</Route>
        <Route path="/crew/:tab">{p => <Crew params={p} />}</Route>
        <Route path="/timesheet" component={Timesheet} />
        <Route path="/expenses" component={Expenses} />
        <Route path="/expenses/reports/:id">
          {p => <ExpenseReport key={p.id} id={p.id} />}
        </Route>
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
      <LangScope>
        <AppShell>
          <Routes />
        </AppShell>
      </LangScope>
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
          <ConfirmHost />
          <Hints />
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
