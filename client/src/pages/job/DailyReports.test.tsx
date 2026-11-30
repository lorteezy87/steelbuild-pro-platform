// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** What the screen is given; each test sets it before rendering. */
const world = vi.hoisted(() => ({
  list: { data: [] as unknown[], isLoading: false, error: null as unknown },
  params: {} as { a?: string },
  privileges: new Set<string>(),
  navigate: vi.fn(),
  editor: vi.fn(),
}));

vi.mock("@/lib/trpc", () => ({
  trpc: { daily: { list: { useQuery: () => world.list } } },
}));
vi.mock("./JobContext", () => ({
  useJob: () => ({
    projectId: 7,
    params: world.params,
    can: (privilege: string) => world.privileges.has(privilege),
  }),
  useJobInvalidate: () => vi.fn(),
}));
vi.mock("@/lib/ref", () => ({
  useRefData: () => ({ userName: (id: number | null) => `Person ${id}` }),
}));
vi.mock("wouter", () => ({ useLocation: () => ["", world.navigate] }));
vi.mock("@/features/daily/ReportEditor", () => ({
  reportTone: () => "gray",
  ReportEditor: (props: { reportId: number | null; canCreate: boolean }) => {
    world.editor(props);
    return <div>report editor {props.reportId ?? "new"}</div>;
  },
}));

import DailyReports from "./DailyReports";

const report = (id: number, status: string, extra: object = {}) => ({
  id,
  reportDate: "2026-11-2" + id,
  foremanId: 3,
  status,
  crewCount: 4,
  crewHours: 36.5,
  tons: 12.5,
  pieces: 18,
  weather: "Clear",
  ...extra,
});

beforeEach(() => {
  world.list = { data: [], isLoading: false, error: null };
  world.params = {};
  world.privileges = new Set();
  world.navigate.mockReset();
  world.editor.mockReset();
});
afterEach(cleanup);

describe("Daily field report register", () => {
  it("lists each report with its status, crew hours, tons and pieces", () => {
    world.list.data = [report(1, "draft"), report(2, "approved")];
    render(<DailyReports />);
    expect(screen.getByText("Draft")).toBeTruthy();
    expect(screen.getByText("Approved")).toBeTruthy();
    expect(screen.getAllByText("Person 3")).toHaveLength(2);
    expect(screen.getAllByText("18")).toHaveLength(2);
    expect(screen.getAllByText(/36\.5/)).toHaveLength(2);
    expect(screen.getAllByText(/12\.5 t/)).toHaveLength(2);
  });

  it("opens a report when its row is clicked", () => {
    world.list.data = [report(2, "submitted")];
    render(<DailyReports />);
    fireEvent.click(screen.getByText("Submitted"));
    expect(world.navigate).toHaveBeenCalledWith("/jobs/7/daily/2");
  });

  it("hides New report from people who may not create reports", () => {
    render(<DailyReports />);
    expect(screen.queryByText("New report")).toBeNull();
  });

  it("starts a new report for people who may create them", () => {
    world.privileges.add("dailyreport.create");
    render(<DailyReports />);
    fireEvent.click(screen.getByText("New report"));
    expect(world.navigate).toHaveBeenCalledWith("/jobs/7/daily/new");
  });

  it("says what to do when the job has no reports", () => {
    render(<DailyReports />);
    expect(screen.getByText("No field reports.")).toBeTruthy();
  });

  it("shows the server's message when the list cannot be read", () => {
    world.list.error = { message: "You do not have access to this job" };
    render(<DailyReports />);
    expect(screen.getByText(/You do not have access to this job/)).toBeTruthy();
  });

  it("opens the editor for the report in the address", () => {
    world.params = { a: "2" };
    world.list.data = [report(2, "submitted")];
    render(<DailyReports />);
    expect(screen.getByText("report editor 2")).toBeTruthy();
    expect(world.editor.mock.calls[0][0]).toMatchObject({
      projectId: 7,
      reportId: 2,
      canCreate: false,
    });
  });

  it("does not open a new report for someone who may not create one", () => {
    world.params = { a: "new" };
    render(<DailyReports />);
    expect(screen.queryByText(/report editor/)).toBeNull();
  });

  it("refuses an address that is not a report number", () => {
    world.params = { a: "abc" };
    render(<DailyReports />);
    expect(screen.getByText(/Invalid report id/)).toBeTruthy();
    expect(screen.queryByText(/report editor/)).toBeNull();
  });
});
