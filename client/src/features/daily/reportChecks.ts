import { t } from "@/lib/i18n";
import type { CrewLine, EquipmentLine, ProgressLine } from "./ReportLines";

/** Hours over this on one person in one day are almost always a typo (8 typed as 80 is refused; 18 is not). */
export const LONG_DAY_HOURS = 14;

export type ReportCheckInput = {
  workPerformed: string;
  crew: CrewLine[];
  equipment: EquipmentLine[];
  progress: ProgressLine[];
};

/**
 * What a superintendent would send back. Shown before Submit; the foreman can still submit, because a
 * rain-out day really can have no tons. Each line says what to fix in field words.
 */
export function reportWarnings(
  r: ReportCheckInput,
  names: {
    person?: (id: number) => string;
    equipment?: (id: number) => string;
    task?: (id: number) => string;
  } = {}
) {
  const person = names.person ?? (id => `Person ${id}`);
  const equip = names.equipment ?? (id => `Equipment ${id}`);
  const task = names.task ?? (id => `Sequence ${id}`);
  const out: string[] = [];
  if (!r.crew.length) out.push(t("No crew on the report."));
  const noHours = r.crew.filter(c => c.userId && c.stHours + c.otHours === 0);
  if (noHours.length)
    out.push(
      t(
        noHours.length === 1
          ? "{who} has 0 hours. Enter hours or remove the line."
          : "{who} have 0 hours. Enter hours or remove the line.",
        { who: list(noHours.map(c => person(c.userId))) }
      )
    );
  const long = r.crew.filter(
    c => c.userId && c.stHours + c.otHours > LONG_DAY_HOURS
  );
  if (long.length)
    out.push(
      t("{who}: over {max} hours in one day. Check for a typo.", {
        who: list(
          long.map(c => `${person(c.userId)} (${c.stHours + c.otHours} h)`)
        ),
        max: LONG_DAY_HOURS,
      })
    );
  const idle = r.equipment.filter(
    e => e.equipmentId && e.operatingHours + e.standbyHours === 0
  );
  if (idle.length)
    out.push(
      t(
        "{what}: 0 operating and 0 standby hours. Enter hours or remove the line.",
        { what: list(idle.map(e => equip(e.equipmentId))) }
      )
    );
  const empty = r.progress.filter(
    p => p.taskId && p.tons === 0 && p.pieces === 0
  );
  if (empty.length)
    out.push(
      t("{what}: 0 tons and 0 pieces. Enter what was set or remove the line.", {
        what: list(empty.map(p => task(p.taskId))),
      })
    );
  const hours = r.crew.reduce((s, c) => s + c.stHours + c.otHours, 0);
  if (hours > 0 && !r.workPerformed.trim())
    out.push(t("Work performed is blank. Say what the crew did."));
  return out;
}

const list = (xs: string[]) =>
  xs.length <= 3
    ? xs.join(", ")
    : t("{first} and {n} more", {
        first: xs.slice(0, 3).join(", "),
        n: xs.length - 3,
      });

export type PreviousReport = {
  reportDate: string;
  crew: CrewLine[];
  equipment: EquipmentLine[];
  taskIds: number[];
};

/**
 * A new report started from the last one: same people and roles, same equipment and hours, and a line
 * for each sequence still open, with tons and pieces left at 0 for today's count.
 */
export function startFromPrevious(
  prev: PreviousReport,
  openTaskIds: Set<number>
): { crew: CrewLine[]; equipment: EquipmentLine[]; progress: ProgressLine[] } {
  return {
    crew: prev.crew.map(c => ({
      ...c,
      taskId: c.taskId && openTaskIds.has(c.taskId) ? c.taskId : null,
    })),
    equipment: prev.equipment.map(e => ({ ...e })),
    progress: prev.taskIds
      .filter(id => openTaskIds.has(id))
      .map(taskId => ({ taskId, tons: 0, pieces: 0, note: null })),
  };
}
