import {
  ConfirmButton,
  NumberInput,
  SimpleSelect,
} from "@/components/ks/Controls";
import { Button } from "@/components/ui/button";
import { COLUMNS } from "@/features/gantt/editing";
import { useGridEditor } from "@/features/gantt/useGridEditor";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { DEP_TYPES } from "@shared/domain";
import { GitBranch, Trash2, X } from "lucide-react";
import { type LinkType } from "./linkType";

export function CellEditBar({
  editor,
}: {
  editor: ReturnType<typeof useGridEditor>;
}) {
  if (!editor.state.draft) return null;
  return (
    <div
      data-cell-editor
      className="sticky bottom-0 z-40 mt-2 flex flex-wrap items-center gap-2 rounded-md border border-[var(--ks-rule)] bg-[var(--ks-rule-soft)] p-2 text-xs"
      aria-live="polite"
    >
      <span className="font-medium">
        Editing{" "}
        {COLUMNS.find(c => c.key === editor.state.draft?.cell.column)?.label}:{" "}
        {editor.state.draft.original.name}
      </span>
      <Input
        aria-label="Retained draft value"
        className="h-11 min-w-24 max-w-md flex-1"
        value={editor.state.draft.text}
        readOnly={editor.pending}
        onChange={event => editor.change(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter" || event.key === "Tab") {
            event.preventDefault();
            void editor.save(
              event.key === "Enter"
                ? "down"
                : event.shiftKey
                  ? "backtab"
                  : "tab"
            );
          } else if (event.key === "Escape") {
            event.preventDefault();
            editor.cancel();
          }
        }}
      />
      <Button
        size="sm"
        className="min-h-11"
        disabled={editor.pending}
        onClick={() =>
          void editor.save("down", {
            overwrite: !!editor.state.draft?.conflict,
          })
        }
      >
        {editor.pending
          ? "Saving…"
          : editor.state.draft.conflict
            ? "Overwrite by retry"
            : editor.state.draft.error
              ? "Retry save"
              : "Save"}
      </Button>
      {editor.state.draft.conflict && (
        <Button
          size="sm"
          variant="outline"
          className="min-h-11"
          disabled={editor.pending}
          onClick={() => void editor.reloadLatest()}
        >
          Reload latest
        </Button>
      )}
      <Button
        size="sm"
        variant="outline"
        className="min-h-11"
        disabled={editor.pending}
        onClick={editor.cancel}
      >
        Revert
      </Button>
      {editor.state.draft.error && (
        <p
          id="gantt-edit-error"
          role="alert"
          className="w-full text-[var(--ks-red-strong)]"
        >
          {editor.state.draft.error}
        </p>
      )}
    </div>
  );
}

export function LinkEditor({
  busy,
  editable,
  lag,
  linkType,
  removeLink,
  selectedLink,
  setLag,
  setLinkType,
  setSelectedDependency,
  taskNames,
  updateLink,
}: {
  busy: boolean;
  editable: boolean;
  lag: number | null;
  linkType: LinkType;
  removeLink: ReturnType<typeof trpc.tasks.removeDependency.useMutation>;
  selectedLink: {
    id: number;
    predecessorId: number;
    successorId: number;
    type: string;
    lagDays: number;
  };
  setLag: import("react").Dispatch<
    import("react").SetStateAction<number | null>
  >;
  setLinkType: import("react").Dispatch<
    import("react").SetStateAction<LinkType>
  >;
  setSelectedDependency: import("react").Dispatch<
    import("react").SetStateAction<number | null>
  >;
  taskNames: Map<number, `${string} ${string}`>;
  updateLink: ReturnType<typeof trpc.tasks.updateDependency.useMutation>;
}) {
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2 border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-3 py-2 text-[12px]">
      <GitBranch className="size-3.5 shrink-0 text-[var(--ks-accent-ink)]" />
      <span
        className="min-w-0 flex-1 truncate"
        data-hint={`${taskNames.get(selectedLink.predecessorId)} → ${taskNames.get(selectedLink.successorId)}`}
      >
        {taskNames.get(selectedLink.predecessorId)} →{" "}
        {taskNames.get(selectedLink.successorId)}
      </span>
      {editable ? (
        <>
          <SimpleSelect
            value={linkType}
            options={DEP_TYPES}
            onChange={v => v && setLinkType(v)}
            className="h-7 w-[155px]"
            size="sm"
            disabled={busy}
          />
          <span className="label-caps">Lag days</span>
          <NumberInput
            value={lag}
            onChange={setLag}
            min={-365}
            className="h-7 w-[70px]"
            disabled={busy}
          />
          <Button
            size="sm"
            variant="outline"
            className="h-7"
            disabled={busy || lag === null || lag < -365 || lag > 365}
            onClick={() =>
              lag !== null &&
              updateLink.mutate({
                id: selectedLink.id,
                type: linkType,
                lagDays: lag,
              })
            }
          >
            Apply
          </Button>
          <ConfirmButton
            title="Remove this dependency?"
            body="The successor schedule will be recalculated."
            destructive
            disabled={busy}
            confirmLabel="Remove link"
            onConfirm={() => removeLink.mutate({ id: selectedLink.id })}
          >
            <Trash2 className="size-3.5" /> Remove
          </ConfirmButton>
        </>
      ) : (
        <span className="num">
          {selectedLink.type} · {selectedLink.lagDays}d lag
        </span>
      )}
      <Button
        size="sm"
        variant="ghost"
        className="h-7 w-7 p-0"
        aria-label="Close dependency details"
        onClick={() => setSelectedDependency(null)}
      >
        <X className="size-3.5" />
      </Button>
    </div>
  );
}

export function QuickAddBar({
  busy,
  quick,
  quickAdd,
  quickBusy,
  quickError,
  quickNote,
  quickRef,
  setQuick,
  setQuickError,
}: {
  busy: boolean;
  quick: string;
  quickAdd: (text: string) => Promise<void>;
  quickBusy: boolean;
  quickError: string | null;
  quickNote: string | null;
  quickRef: React.RefObject<HTMLInputElement | null>;
  setQuick: React.Dispatch<React.SetStateAction<string>>;
  setQuickError: import("react").Dispatch<
    import("react").SetStateAction<string | null>
  >;
}) {
  return (
    <form
      className="mt-2 flex flex-wrap items-start gap-2"
      onSubmit={event => {
        event.preventDefault();
        void quickAdd(quick);
      }}
    >
      <div className="min-w-[280px] flex-1">
        <Input
          ref={quickRef}
          aria-label="Quick add tasks"
          aria-describedby="quick-add-help"
          aria-invalid={!!quickError}
          className="h-9 [@media(pointer:coarse)]:h-11"
          placeholder="Quick add: Erect Building A, 5d, 12/1   (Enter adds it; paste a list to add many)"
          value={quick}
          disabled={quickBusy}
          onChange={event => {
            setQuick(event.target.value);
            if (quickError) setQuickError(null);
          }}
          onPaste={event => {
            const pasted = event.clipboardData.getData("text");
            // A pasted list goes in as one task per line instead of being squeezed into this one-line box.
            if (/\r?\n/.test(pasted.trim())) {
              event.preventDefault();
              void quickAdd(pasted);
            }
          }}
        />
        <p id="quick-add-help" className="mt-1 text-xs text-muted-foreground">
          Name, then days (5d, 2w) and start (12/1, today, or TBD) if you have
          them. 0d or "MS: name" makes a milestone. It is added after the open
          row, or at the end. In the grid, a date cell also takes t, tom, +3, -2
          and TBD.
        </p>
        {quickError && (
          <p role="alert" className="mt-1 text-xs text-[var(--ks-red-strong)]">
            {quickError}
          </p>
        )}
        {quickNote && (
          <p
            role="status"
            className="mt-1 text-xs text-[var(--ks-amber-strong,#92400e)]"
          >
            {quickNote}
          </p>
        )}
      </div>
      <Button
        type="submit"
        size="sm"
        className="h-9 [@media(pointer:coarse)]:h-11"
        disabled={!quick.trim() || quickBusy || busy}
      >
        {quickBusy ? "Adding…" : "Add"}
      </Button>
    </form>
  );
}
