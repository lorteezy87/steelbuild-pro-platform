// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BulkBar, FilterChips, IconTool, StatStrip } from "./CommandBar";
import type { ScheduleStats } from "./editing";

afterEach(cleanup);

const stats: ScheduleStats = {
  tasks: 46,
  complete: 35,
  late: 2,
  blocked: 0,
  critical: 7,
  finish: "2027-01-07",
};

describe("Schedule summary strip", () => {
  it("shows the counts and filters when Late is clicked", () => {
    const onFilter = vi.fn();
    render(
      <StatStrip stats={stats} shown={50} filter="all" onFilter={onFilter} />
    );
    expect(screen.getByText("46")).toBeTruthy();
    expect(screen.getByText("35%")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Late/ }));
    expect(onFilter).toHaveBeenCalledWith("late");
  });

  it("clears the filter when the active count is clicked again", () => {
    const onFilter = vi.fn();
    render(
      <StatStrip stats={stats} shown={2} filter="late" onFilter={onFilter} />
    );
    const late = screen.getByRole("button", { name: /Late/ });
    expect(late.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(late);
    expect(onFilter).toHaveBeenCalledWith("all");
  });

  it("does not filter while a cell edit is open", () => {
    const onFilter = vi.fn();
    render(
      <StatStrip
        stats={stats}
        shown={50}
        filter="all"
        onFilter={onFilter}
        disabled
      />
    );
    // With filtering off the counts are plain text, not buttons.
    expect(screen.queryByRole("button", { name: /Late/ })).toBeNull();
    expect(onFilter).not.toHaveBeenCalled();
  });

  it("says TBD when no task has a finish date", () => {
    render(
      <StatStrip
        stats={{ ...stats, finish: null }}
        shown={0}
        filter="all"
        onFilter={() => undefined}
      />
    );
    expect(screen.getByText("TBD")).toBeTruthy();
  });
});

describe("Schedule filter chips", () => {
  it("marks the active filter and reports a new choice", () => {
    const onFilter = vi.fn();
    render(<FilterChips filter="blocked" onFilter={onFilter} />);
    expect(
      screen
        .getByRole("button", { name: "Blocked" })
        .getAttribute("aria-pressed")
    ).toBe("true");
    expect(
      screen.getByRole("button", { name: "All" }).getAttribute("aria-pressed")
    ).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "This week" }));
    expect(onFilter).toHaveBeenCalledWith("week");
  });
});

describe("Schedule bulk bar", () => {
  const handlers = () => ({
    onShift: vi.fn(),
    onMove: vi.fn(),
    onPercent: vi.fn(),
    onDelete: vi.fn(),
    onClear: vi.fn(),
  });

  it("offers every action to an editor", () => {
    const h = handlers();
    render(<BulkBar count={3} editable progressable disabled={false} {...h} />);
    expect(screen.getByText("3 selected")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Shift dates/ }));
    fireEvent.click(screen.getByRole("button", { name: /Move to/ }));
    fireEvent.click(screen.getByRole("button", { name: /Delete/ }));
    fireEvent.click(screen.getByRole("button", { name: /Clear/ }));
    expect(h.onShift).toHaveBeenCalledOnce();
    expect(h.onMove).toHaveBeenCalledOnce();
    expect(h.onDelete).toHaveBeenCalledOnce();
    expect(h.onClear).toHaveBeenCalledOnce();
  });

  it("hides date, move and delete from someone who can only report progress", () => {
    render(
      <BulkBar
        count={2}
        editable={false}
        progressable
        disabled={false}
        {...handlers()}
      />
    );
    expect(screen.queryByRole("button", { name: /Shift dates/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Delete/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Set percent/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Clear/ })).toBeTruthy();
  });

  it("holds the actions while a save is running but still lets the selection be cleared", () => {
    const h = handlers();
    render(<BulkBar count={2} editable progressable disabled {...h} />);
    const remove = screen.getByRole("button", {
      name: /Delete/,
    }) as HTMLButtonElement;
    expect(remove.disabled).toBe(true);
    fireEvent.click(remove);
    expect(h.onDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Clear/ }));
    expect(h.onClear).toHaveBeenCalledOnce();
  });
});

describe("Schedule icon buttons", () => {
  it("carry a name, the shortcut, and the pressed state", () => {
    render(
      <IconTool label="Duplicate" shortcut="Ctrl+D" pressed>
        x
      </IconTool>
    );
    const button = screen.getByRole("button", { name: "Duplicate" });
    expect(button.getAttribute("aria-keyshortcuts")).toBe("Control+D");
    expect(button.getAttribute("title")).toBeNull();
    expect(button.getAttribute("aria-pressed")).toBe("true");
  });
});
