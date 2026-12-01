type ViewerKey = Pick<
  KeyboardEvent,
  "key" | "shiftKey" | "ctrlKey" | "metaKey" | "altKey" | "defaultPrevented"
>;
type ViewerAction =
  | "fit"
  | "top"
  | "3d"
  | "clear"
  | "zoomIn"
  | "zoomOut"
  | "measure"
  | null;

/** Leave fullscreen Escape and Shift+F unconsumed for the panel's bubble-phase hook. */
export function viewerKeyAction(
  event: ViewerKey,
  fullscreen: boolean
): ViewerAction {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey)
    return null;
  const key = event.key.toLowerCase();
  if (key === "f" && !event.shiftKey) return "fit";
  if (key === "t") return "top";
  if (key === "a") return "3d";
  if (key === "m") return "measure";
  if (key === "escape") return fullscreen ? null : "clear";
  if (key === "+" || key === "=") return "zoomIn";
  if (key === "-" || key === "_") return "zoomOut";
  return null;
}
