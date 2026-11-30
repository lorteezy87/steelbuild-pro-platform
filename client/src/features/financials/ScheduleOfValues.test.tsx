// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => {
  const mutation = () => ({ mutate: vi.fn(), isPending: false });
  return {
    get: { data: null as unknown, isLoading: false, error: null as unknown },
    saveLine: mutation(),
    addLines: mutation(),
    deleteLine: mutation(),
    createApp: mutation(),
  };
});

vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({ sov: { invalidate: vi.fn() } }),
    sov: {
      get: { useQuery: () => world.get },
      saveLine: { useMutation: () => world.saveLine },
      addLines: { useMutation: () => world.addLines },
      deleteLine: { useMutation: () => world.deleteLine },
      createApp: { useMutation: () => world.createApp },
    },
  },
}));

import { ScheduleOfValues } from "./ScheduleOfValues";

const line = (
  id: number,
  description: string,
  scheduledValue: number,
  billedToDate = 0
) => ({
  id,
  section: "base",
  itemNo: id,
  description,
  scheduledValue,
  billedToDate,
  pct: scheduledValue ? (billedToDate / scheduledValue) * 100 : 0,
});
const sov = (extra: object = {}) => ({
  canEdit: true,
  contractValue: 140000,
  totals: { base: 140000, changeOrder: 0, total: 140000 },
  lines: [
    line(1, "Structural steel erection", 100000, 25000),
    line(2, "Metal deck", 40000),
  ],
  apps: [],
  ...extra,
});

beforeEach(() => {
  world.get = { data: sov(), isLoading: false, error: null };
  for (const key of [
    "saveLine",
    "addLines",
    "deleteLine",
    "createApp",
  ] as const)
    world[key].mutate.mockReset();
});
afterEach(cleanup);

describe("Schedule of values", () => {
  it("shows each line with scheduled value, billed to date and balance to finish", () => {
    render(<ScheduleOfValues projectId={7} />);
    expect(screen.getByText("Structural steel erection")).toBeTruthy();
    expect(screen.getAllByText("$100,000").length).toBeGreaterThan(0);
    expect(screen.getAllByText("$25,000").length).toBeGreaterThan(0);
    expect(screen.getAllByText("$75,000").length).toBeGreaterThan(0);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("warns when the base lines do not add up to the contract value", () => {
    world.get.data = sov({ contractValue: 120000 });
    render(<ScheduleOfValues projectId={7} />);
    const alert = screen.getByRole("alert").textContent ?? "";
    expect(alert).toContain("$20,000 over");
    expect(alert).toContain("contract value of $120,000");
  });

  it("says under, not over, when the lines fall short of the contract", () => {
    world.get.data = sov({ contractValue: 150000 });
    render(<ScheduleOfValues projectId={7} />);
    expect(screen.getByRole("alert").textContent).toContain("$10,000 under");
  });

  it("gives read-only users no way to change lines or start an application", () => {
    world.get.data = sov({ canEdit: false });
    render(<ScheduleOfValues projectId={7} />);
    expect(screen.queryByText("Add line")).toBeNull();
    expect(screen.queryByText("Paste lines")).toBeNull();
    expect(screen.queryByText("New application")).toBeNull();
  });

  it("saves a new line with its description and scheduled value", () => {
    render(<ScheduleOfValues projectId={7} />);
    fireEvent.click(screen.getByText("Add line"));
    fireEvent.change(screen.getByLabelText("Description of work"), {
      target: { value: "  Stairs  " },
    });
    const value = screen.getByPlaceholderText("0");
    fireEvent.change(value, { target: { value: "8500" } });
    fireEvent.blur(value);
    fireEvent.click(screen.getByText("Save"));
    expect(world.saveLine.mutate).toHaveBeenCalledTimes(1);
    expect(world.saveLine.mutate.mock.calls[0][0]).toMatchObject({
      projectId: 7,
      section: "base",
      description: "Stairs",
      scheduledValue: 8500,
    });
  });

  it("does not save a line with no scheduled value", () => {
    render(<ScheduleOfValues projectId={7} />);
    fireEvent.click(screen.getByText("Add line"));
    fireEvent.change(screen.getByLabelText("Description of work"), {
      target: { value: "Stairs" },
    });
    fireEvent.click(screen.getByText("Save"));
    expect(world.saveLine.mutate).not.toHaveBeenCalled();
  });
});

describe("Pay application register", () => {
  it("will not start an application until a period-to date is picked", () => {
    const { container } = render(<ScheduleOfValues projectId={7} />);
    const start = screen.getByText("New application").closest("button")!;
    expect(start.disabled).toBe(true);
    fireEvent.change(container.querySelector('input[type="date"]')!, {
      target: { value: "2026-11-30" },
    });
    expect(start.disabled).toBe(false);
    fireEvent.click(start);
    expect(world.createApp.mutate).toHaveBeenCalledTimes(1);
    expect(world.createApp.mutate.mock.calls[0][0]).toMatchObject({
      projectId: 7,
      periodTo: "2026-11-30",
    });
  });

  it("asks for the schedule of values before any application", () => {
    world.get.data = sov({
      lines: [],
      totals: { base: 0, changeOrder: 0, total: 0 },
    });
    render(<ScheduleOfValues projectId={7} />);
    expect(screen.getByText(/Enter the schedule of values first/)).toBeTruthy();
    expect(screen.queryByText("New application")).toBeNull();
  });

  it("lists each application with its status and current payment due", () => {
    world.get.data = sov({
      apps: [
        {
          id: 5,
          number: 1,
          periodTo: "2026-10-31",
          status: "submitted",
          completedAndStored: 25000,
          retainage: 2500,
          currentPaymentDue: 22500,
        },
        {
          id: 6,
          number: 2,
          periodTo: "2026-11-30",
          status: "draft",
          completedAndStored: 40000,
          retainage: 4000,
          currentPaymentDue: 13500,
        },
      ],
    });
    render(<ScheduleOfValues projectId={7} />);
    expect(screen.getByText("No. 1")).toBeTruthy();
    expect(screen.getByText("Submitted")).toBeTruthy();
    expect(screen.getByText("Draft")).toBeTruthy();
    expect(screen.getByText("$22,500")).toBeTruthy();
    expect(screen.getByText("$13,500")).toBeTruthy();
  });

  it("shows the server's message when the schedule cannot be read", () => {
    world.get = {
      data: null,
      isLoading: false,
      error: { message: "Financials are hidden for your role" },
    };
    render(<ScheduleOfValues projectId={7} />);
    expect(
      screen.getByText(/Financials are hidden for your role/)
    ).toBeTruthy();
  });
});
