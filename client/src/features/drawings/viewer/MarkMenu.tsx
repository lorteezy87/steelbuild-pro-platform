/** The right-click menu on the drawing (press and hold on a touch screen). */
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  MARK_STATUSES,
  MARK_STATUS_NAMES,
  type MarkStatus,
} from "@shared/marks";
import type { MouseEvent, ReactElement } from "react";
import type { MarkEditing } from "./useMarkEditing";
import type { Markups } from "./useMarkups";

export function MarkMenu({
  children,
  disabled,
  onRightClick,
  marks,
  editing,
  pasteHere,
  selectAll,
  fit,
  openPalette,
  focusSheet,
}: {
  /** the drawing */
  children: ReactElement;
  disabled: boolean;
  /** selects what is under the pointer; true when the click was used for something else */
  onRightClick: (e: MouseEvent) => boolean;
  marks: Markups;
  editing: MarkEditing;
  pasteHere: () => void;
  selectAll: () => void;
  fit: () => void;
  openPalette: () => void;
  focusSheet: () => void;
}) {
  const { picked, canMark } = marks,
    one = picked.length === 1 ? picked[0] : null,
    mine = picked.filter(marks.mayEdit);
  const status = picked.every(m => m.status === picked[0].status)
    ? picked[0]?.status
    : "";
  const item = (label: string, keys: string, run: () => void, off = false) => (
    <ContextMenuItem key={label} disabled={off} onSelect={run}>
      {label}
      {keys && <ContextMenuShortcut>{keys}</ContextMenuShortcut>}
    </ContextMenuItem>
  );
  return (
    <ContextMenu>
      <ContextMenuTrigger
        asChild
        disabled={disabled}
        onContextMenu={e => {
          if (disabled || onRightClick(e)) e.preventDefault();
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent
        className="min-w-[210px]"
        onCloseAutoFocus={e => {
          e.preventDefault();
          // typing on the sheet may have started from this menu
          if (!document.activeElement?.closest("textarea")) focusSheet();
        }}
      >
        {canMark && picked.length > 0 && (
          <>
            {one &&
              ["text", "note", "callout", "cloudnote"].includes(one.kind) &&
              item(
                "Edit text",
                "Enter",
                () => setTimeout(() => editing.editText(one), 0),
                !mine.length
              )}
            <ContextMenuSub>
              <ContextMenuSubTrigger>Review status</ContextMenuSubTrigger>
              <ContextMenuSubContent>
                <ContextMenuRadioGroup
                  value={status}
                  onValueChange={s => editing.review(picked, s as MarkStatus)}
                >
                  {MARK_STATUSES.map(s => (
                    <ContextMenuRadioItem key={s} value={s}>
                      {MARK_STATUS_NAMES[s]}
                    </ContextMenuRadioItem>
                  ))}
                </ContextMenuRadioGroup>
              </ContextMenuSubContent>
            </ContextMenuSub>
            <ContextMenuSeparator />
            {item("Cut", "Ctrl+X", editing.cut, !mine.length)}
            {item("Copy", "Ctrl+C", editing.copy)}
            {item("Duplicate", "Ctrl+D", editing.duplicate)}
            <ContextMenuSeparator />
            {item("Copy style", "", editing.copyStyle)}
            {item(
              "Paste style",
              "",
              editing.pasteStyle,
              !mine.length || !editing.canPasteStyle()
            )}
            <ContextMenuSeparator />
          </>
        )}
        {canMark && item("Paste", "Ctrl+V", pasteHere, !editing.canPaste())}
        {canMark &&
          (picked.length > 0
            ? item("Delete", "Del", () => marks.remove(picked), !mine.length)
            : item("Select all", "Ctrl+A", selectAll))}
        {!picked.length && (
          <>
            {canMark && <ContextMenuSeparator />}
            {item("Fit sheet", "0", fit)}
            {item("Find a tool or sheet…", "Ctrl+K", openPalette)}
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
