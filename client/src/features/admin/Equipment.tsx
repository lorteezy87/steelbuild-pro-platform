import { useRefData } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import { fmtMoney } from "@/lib/format";
import { EQUIPMENT_TYPES } from "@shared/domain";
import { CHARGE_BASES, type ChargeBasis } from "@shared/equipmentPricing";

type RateRow = {
  chargeBasis: string;
  hourlyRate: number | null;
  standbyRate: number | null;
  dailyRate: number | null;
  weeklyRate: number | null;
  monthlyRate: number | null;
};
/** The rates that apply to the unit's basis; "No rate" when that basis has none (it would cost $0). */
function rateSummary(r: RateRow): string {
  const m = (v: number | null | undefined, unit: string) =>
    v ? `${fmtMoney(v, { cents: true })}/${unit}` : null;
  const parts =
    r.chargeBasis === "hour"
      ? [
          m(r.hourlyRate, "hr"),
          r.standbyRate
            ? `standby ${fmtMoney(r.standbyRate, { cents: true })}/hr`
            : null,
        ]
      : r.chargeBasis === "best"
        ? [m(r.dailyRate, "day"), m(r.weeklyRate, "wk"), m(r.monthlyRate, "mo")]
        : r.chargeBasis === "week"
          ? [m(r.weeklyRate, "wk")]
          : r.chargeBasis === "month"
            ? [m(r.monthlyRate, "mo")]
            : [m(r.dailyRate, "day")];
  const shown = parts.filter(Boolean).join(" · ");
  return shown || (r.hourlyRate === null ? "—" : "No rate");
}
import {
  ReferenceEditor,
  text,
  number,
  nullableText,
  nullableNumber,
  flag,
} from "./Editor";
export default function Equipment() {
  const { ref, companyName } = useRefData();
  const save = trpc.admin.equipment.upsert.useMutation();
  return (
    <ReferenceEditor
      title="Equipment"
      description="Owned and rented field equipment. Per-hour and per-day-used units are costed from daily reports; units charged by the day, week or month on rent are costed from their bookings in the equipment calendar, whether used or not. Rental days run from the start date to the return (end) date, return day not charged. A month is a 28-day billing cycle; a started week or month is charged in full. Best rate bills the cheapest mix, like a rental house."
      rows={ref?.equipment ?? []}
      columns={[
        { label: "Name", cell: r => r.name },
        {
          label: "Type",
          cell: r =>
            EQUIPMENT_TYPES[r.type as keyof typeof EQUIPMENT_TYPES] ?? r.type,
        },
        { label: "Ownership", cell: r => r.ownership },
        { label: "Vendor", cell: r => companyName(r.vendorCompanyId) },
        {
          label: "Charged by",
          cell: r =>
            CHARGE_BASES[r.chargeBasis as ChargeBasis] ?? r.chargeBasis,
        },
        {
          label: "Rates",
          cell: r => <span className="num">{rateSummary(r)}</span>,
        },
        {
          label: "Units",
          cell: r => <span className="num">{r.quantity}</span>,
        },
        { label: "Active", cell: r => (r.isActive ? "Yes" : "No") },
      ]}
      fields={[
        { key: "name", label: "Name", required: true },
        {
          key: "type",
          label: "Type",
          type: "select",
          options: EQUIPMENT_TYPES,
        },
        { key: "capacity", label: "Capacity" },
        {
          key: "ownership",
          label: "Ownership",
          type: "select",
          options: { owned: "Owned", rented: "Rented" },
        },
        {
          key: "vendorCompanyId",
          label: "Vendor",
          type: "select",
          nullable: true,
          options: (ref?.companies ?? []).map(c => ({
            value: String(c.id),
            label: c.name,
          })),
        },
        {
          key: "chargeBasis",
          label: "Charge by",
          type: "select",
          options: CHARGE_BASES,
        },
        { key: "hourlyRate", label: "Operating rate / hr", type: "number" },
        { key: "standbyRate", label: "Standby rate / hr", type: "number" },
        { key: "dailyRate", label: "Day rate", type: "number" },
        { key: "weeklyRate", label: "Week rate", type: "number" },
        { key: "monthlyRate", label: "Month rate (28 days)", type: "number" },
        {
          key: "quantity",
          label: "Units (multiplies day / week / month)",
          type: "number",
        },
        { key: "isActive", label: "Active", type: "check" },
      ]}
      defaults={{
        name: "",
        type: "crane",
        capacity: "",
        ownership: "rented",
        vendorCompanyId: null,
        hourlyRate: 0,
        standbyRate: 0,
        chargeBasis: "hour",
        dailyRate: 0,
        weeklyRate: 0,
        monthlyRate: 0,
        quantity: 1,
        isActive: true,
      }}
      onSave={(d, id) =>
        save.mutateAsync({
          id,
          name: text(d, "name"),
          type: text(d, "type"),
          capacity: nullableText(d, "capacity"),
          ownership: text(d, "ownership") as "owned" | "rented",
          vendorCompanyId: nullableNumber(d, "vendorCompanyId"),
          hourlyRate: number(d, "hourlyRate"),
          standbyRate: number(d, "standbyRate"),
          chargeBasis: text(d, "chargeBasis") as ChargeBasis,
          dailyRate: number(d, "dailyRate"),
          weeklyRate: number(d, "weeklyRate"),
          monthlyRate: number(d, "monthlyRate"),
          quantity: Math.max(1, Math.round(number(d, "quantity") || 1)),
          isActive: flag(d, "isActive"),
        })
      }
    />
  );
}
