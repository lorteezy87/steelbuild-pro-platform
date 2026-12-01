/**
 * Sheet viewer (ported from SteelBuild app/viewer.jsx): a full-screen drawing viewer for every sheet in the job's
 * register. Renders the revision's PDF sharp at any zoom (a whole-page image plus, once the view settles, a sharp
 * render of just the visible area), falls back to the stored preview image, links callouts to the sheets and details
 * they reference (callouts.ts), searches the sheet's text and every sheet's, keeps markups and measurements, overlays
 * another revision, exports "PDF with markups", and hosts plugin tabs (plugin.ts).
 *
 * The view transform (k = screen px per page unit, tx/ty = page origin on screen) lives in a ref and is written
 * straight to the DOM, so panning never re-renders anything; the zoom level is committed to state once it settles
 * (stroke widths and tags follow it).
 */
import { cn } from "@/lib/utils";
import { trpc } from "@/lib/trpc";
import { card } from "./MarkCard";
import { fpuOf, polyArea, sqft } from "./marks";
import { type Pending } from "./viewerShared";

export function MarkPrompt({
  commitPending,
  fpu,
  label,
  pending,
  saveM,
  scaleM,
  setLabel,
  setPending,
}: {
  commitPending: () => Promise<void>;
  fpu: ReturnType<typeof fpuOf>;
  label: string;
  pending: Pending;
  saveM: ReturnType<typeof trpc.drawings.saveMark.useMutation>;
  scaleM: ReturnType<typeof trpc.drawings.setScale.useMutation>;
  setLabel: React.Dispatch<React.SetStateAction<string>>;
  setPending: React.Dispatch<React.SetStateAction<Pending | null>>;
}) {
  return (
    <form
      onSubmit={e => {
        e.preventDefault();
        void commitPending();
      }}
      className={cn(
        card,
        "left-1/2 top-3 flex max-w-[92vw] -translate-x-1/2 flex-wrap items-center gap-2 px-3 py-2.5"
      )}
    >
      <label htmlFor="sv-label" className="text-[12px] font-semibold">
        {pending.kind === "cal"
          ? "Real length of the line you drew"
          : pending.kind === "text"
            ? "Text"
            : pending.kind === "note"
              ? "Note"
              : "Note (optional)"}
      </label>
      <input
        id="sv-label"
        autoFocus
        maxLength={500}
        value={label}
        placeholder={
          pending.kind === "cal"
            ? `e.g. 20'-0"`
            : pending.kind === "length" && !fpu
              ? "Set a scale to get the length"
              : ""
        }
        onChange={e => setLabel(e.target.value)}
        className="h-[30px] w-[260px] max-w-[60vw] rounded-[3px] border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-2 text-[13px] outline-none focus:border-[var(--ks-accent)]"
      />
      {pending.kind === "area" && fpu && (
        <span className="num text-[12px] text-[var(--ks-ink-2)]">
          {sqft(polyArea(pending.p) * fpu * fpu)}
        </span>
      )}
      <button
        type="submit"
        disabled={saveM.isPending || scaleM.isPending}
        className="h-[30px] rounded-[3px] bg-[var(--ks-solid)] px-3 text-[12px] font-semibold text-white disabled:opacity-60"
      >
        {pending.kind === "cal" ? "Set scale" : "Save"}
      </button>
      <button
        type="button"
        onClick={() => setPending(null)}
        className="h-[30px] rounded-[3px] border border-[var(--ks-rule)] px-2.5 text-[12px] font-medium"
      >
        Cancel
      </button>
    </form>
  );
}
