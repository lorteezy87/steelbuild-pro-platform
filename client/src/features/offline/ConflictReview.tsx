import type { DraftPayload, JobSnapshot } from "./store";

type Row = { label: string; local: string; server: string; differs: boolean };
const object = (v: unknown): Record<string, unknown> =>
  v != null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
const lines = (v: unknown) => (Array.isArray(v) ? v.map(object) : []);
const text = (v: unknown) =>
  typeof v === "string" && v.trim() ? v : "Not entered";
const number = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) ? String(v) : "Unknown";

/** Only field-facing information is selected; IDs, financial values and posting metadata stay hidden. */
export function conflictRows(
  local: DraftPayload,
  snapshot: unknown,
  job?: JobSnapshot
): Row[] {
  const server = object(snapshot),
    report = object(server.report);
  const person = (id: unknown) =>
    id == null
      ? "Unassigned"
      : job?.users.find(u => u.id === id)?.name ||
        "Person not in cached roster";
  const task = (id: unknown) =>
    id == null
      ? "No task assigned"
      : job?.tasks.find(t => t.id === id)?.name || "Task not in cached job";
  const equipment = (id: unknown) =>
    job?.equipment.find(e => e.id === id)?.name ||
    "Equipment not in cached list";
  const crew = (value: unknown) =>
    lines(value)
      .map(
        (r, i) =>
          `${i + 1}. ${person(r.userId)} · ${task(r.taskId)} · ${number(r.stHours)} regular hours, ${number(r.otHours)} overtime hours`
      )
      .join("\n") || "No crew lines";
  const equipmentLines = (value: unknown) =>
    lines(value)
      .map(
        (r, i) =>
          `${i + 1}. ${equipment(r.equipmentId)} · ${number(r.operatingHours)} operating hours, ${number(r.standbyHours)} standby hours`
      )
      .join("\n") || "No equipment lines";
  const production = (value: unknown) =>
    lines(value)
      .map(
        (r, i) =>
          `${i + 1}. ${task(r.taskId)} · ${number(r.tons)} tons, ${number(r.pieces)} pieces${r.note ? `\n   Note: ${text(r.note)}` : ""}`
      )
      .join("\n") || "No manual production lines";
  const rows: Omit<Row, "differs">[] = [
    {
      label: "Report date",
      local: text(local.reportDate),
      server: text(report.reportDate),
    },
    {
      label: "Foreman",
      local: person(local.foremanId),
      server: person(report.foremanId),
    },
    {
      label: "Weather",
      local: text(local.weather),
      server: text(report.weather),
    },
    {
      label: "Temperature",
      local: text(local.temperature),
      server: text(report.temperature),
    },
    {
      label: "Work performed",
      local: text(local.workPerformed),
      server: text(report.workPerformed),
    },
    {
      label: "Safety notes",
      local: text(local.safetyNotes),
      server: text(report.safetyNotes),
    },
    {
      label: "Delay notes",
      local: text(local.delayNotes),
      server: text(report.delayNotes),
    },
    { label: "Crew hours", local: crew(local.crew), server: crew(server.crew) },
    {
      label: "Equipment hours",
      local: equipmentLines(local.equipment),
      server: equipmentLines(server.equipment),
    },
    {
      label: "Manual production",
      local: production(local.progress),
      server: production(
        lines(server.progress).filter(r => !r.productionEventId)
      ),
    },
  ];
  const identities: Record<string, [unknown, unknown]> = {
    Foreman: [local.foremanId, report.foremanId],
    "Crew hours": [
      local.crew.map(r => [r.userId, r.taskId]),
      lines(server.crew).map(r => [r.userId, r.taskId]),
    ],
    "Equipment hours": [
      local.equipment.map(r => r.equipmentId),
      lines(server.equipment).map(r => r.equipmentId),
    ],
    "Manual production": [
      local.progress.map(r => r.taskId),
      lines(server.progress)
        .filter(r => !r.productionEventId)
        .map(r => r.taskId),
    ],
  };
  return rows.map(row => ({
    ...row,
    differs:
      row.local !== row.server ||
      (!!identities[row.label] &&
        JSON.stringify(identities[row.label][0]) !==
          JSON.stringify(identities[row.label][1])),
  }));
}

export function ConflictReview({
  local,
  snapshot,
  job,
}: {
  local: DraftPayload;
  snapshot: unknown;
  job?: JobSnapshot;
}) {
  if (!object(snapshot).report)
    return (
      <p className="rounded border p-3">
        The server comparison is unavailable. Reconnect and review the current
        online report before resolving this conflict. Your local work remains
        saved.
      </p>
    );
  const rows = conflictRows(local, snapshot, job);
  const linked = lines(object(snapshot).progress).filter(
    r => r.productionEventId
  ).length;
  return (
    <section
      aria-label="Review conflicting report fields"
      className="space-y-3"
    >
      <p className="text-sm">
        Compare your saved field work with the server version returned when the
        conflict occurred. Resolving with local fields creates a new draft edit;
        it does not submit or approve the report.
      </p>
      <div className="space-y-2">
        {rows.map(row => (
          <div
            key={row.label}
            className={`rounded border p-3 ${row.differs ? "border-amber-500" : ""}`}
          >
            <h3 className="font-semibold">
              {row.label}
              {row.differs && (
                <span className="ml-2 text-xs font-normal">Different</span>
              )}
            </h3>
            <div className="mt-2 grid gap-3 md:grid-cols-2">
              <div>
                <p className="text-xs font-semibold text-muted-foreground">
                  Your local version
                </p>
                <p className="whitespace-pre-wrap break-words text-sm">
                  {row.local}
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold text-muted-foreground">
                  Server version
                </p>
                <p className="whitespace-pre-wrap break-words text-sm">
                  {row.server}
                </p>
              </div>
            </div>
          </div>
        ))}
      </div>
      <p className="text-xs">
        {linked
          ? `${linked} model-linked production line${linked === 1 ? " is" : "s are"} preserved separately on the server. `
          : ""}
        Photos upload separately and are shown below. If a person, task or
        equipment name is unavailable, refresh the selected job cache before
        deciding. The server may have changed again since this comparison.
      </p>
    </section>
  );
}
