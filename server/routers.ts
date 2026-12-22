import { safetyRouter } from "./routers/safety";
import { fieldRouter } from "./routers/field";
import { connectRouter } from "./routers/connect";
import { googleRouter } from "./routers/calendarLink";
import { microsoftRouter } from "./routers/microsoft";
import { documentFoldersRouter } from "./routers/documentFolders";
import { onboardingRouter } from "./routers/onboarding";
import { productionRouter } from "./routers/production";
import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, router } from "./_core/trpc";
import { adminRouter } from "./routers/admin";
import { baselinesRouter } from "./routers/baselines";
import { collabRouter } from "./routers/collab";
import { photosRouter } from "./routers/photos";
import { customFieldsRouter } from "./routers/customFields";
import { dailyReportsRouter } from "./routers/dailyReports";
import { dashboardRouter } from "./routers/dashboard";
import { deliveriesRouter } from "./routers/deliveries";
import { drawingsRouter } from "./routers/drawings";
import { modelRouter } from "./routers/model";
import { modelImportsRouter } from "./routers/modelImports";
import { expenseReportsRouter } from "./routers/expenseReports";
import { expensesRouter } from "./routers/expenses";
import { financialsRouter } from "./routers/financials";
import { sovRouter } from "./routers/sov";
import { notesRouter } from "./routers/notes";
import { readinessRouter } from "./routers/readiness";
import { releaseRouter } from "./routers/release";
import { integrationRouter } from "./routers/integration";
import { projectsRouter } from "./routers/projects";
import { refRouter } from "./routers/ref";
import { reportsRouter } from "./routers/reports";
import { crewRouter } from "./routers/crew";
import { crewsRouter } from "./routers/crews";
import { manpowerRouter } from "./routers/manpower";
import { resourcesRouter } from "./routers/resources";
import { tasksRouter } from "./routers/tasks";
import { timeRouter } from "./routers/time";
import { wfRouter } from "./routers/wf";
import { prefsRouter } from "./routers/prefs";
import { procoreRouter } from "./routers/procore";
import { pushRouter } from "./routers/push";
import { viewsRouter } from "./routers/views";
import { companyRouter } from "./routers/company";
import { lookaheadRouter } from "./routers/lookahead";
import { equipmentCalRouter } from "./routers/equipmentCal";
import { schedulesRouter } from "./routers/schedules";
import { boardsRouter } from "./routers/boards";
import { printRouter } from "./routers/print";
import { liftsRouter } from "./routers/lifts";
import { assistantRouter } from "./routers/assistant";
import { agentsRouter } from "./routers/agents";
import { billingRouter } from "./routers/billing";

export const appRouter = router({
  agents: agentsRouter,
  assistant: assistantRouter,
  billing: billingRouter,
  // All API routes live under /api/ so the gateway routes them correctly.
  system: systemRouter,
  onboarding: onboardingRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return {
        success: true,
      } as const;
    }),
  }),
  ref: refRouter,
  admin: adminRouter,
  projects: projectsRouter,
  tasks: tasksRouter,
  baselines: baselinesRouter,
  deliveries: deliveriesRouter,
  drawings: drawingsRouter,
  model: modelRouter,
  modelImports: modelImportsRouter,
  daily: dailyReportsRouter,
  production: productionRouter,
  resources: resourcesRouter,
  crew: crewRouter,
  crews: crewsRouter,
  manpower: manpowerRouter,
  time: timeRouter,
  expenses: expensesRouter,
  expenseReports: expenseReportsRouter,
  financials: financialsRouter,
  sov: sovRouter,
  notes: notesRouter,
  readiness: readinessRouter,
  release: releaseRouter,
  wf: wfRouter,
  customFields: customFieldsRouter,
  reports: reportsRouter,
  collab: collabRouter,
  photos: photosRouter,
  connect: connectRouter,
  microsoft: microsoftRouter,
  google: googleRouter,
  docFolders: documentFoldersRouter,
  integration: integrationRouter,
  dashboard: dashboardRouter,
  field: fieldRouter,
  safety: safetyRouter,
  prefs: prefsRouter,
  push: pushRouter,
  procore: procoreRouter,
  views: viewsRouter,
  company: companyRouter,
  lookahead: lookaheadRouter,
  equipmentCal: equipmentCalRouter,
  schedules: schedulesRouter,
  boards: boardsRouter,
  print: printRouter,
  lifts: liftsRouter,
});

export type AppRouter = typeof appRouter;
