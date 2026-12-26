import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { fmtTons } from "@/lib/format";
import { toast } from "sonner";
import { importPieceLabel, type ImportedPiece } from "@shared/modelImport";
import { MODEL_HANDOFF_KEY } from "@/features/lift/model";
import { lenText } from "../lengthText";
import { elevText } from "../domain";
import type { ModelBox } from "./uploadFilters";

/** Heights within 1/32 inch of zero read as zero, never as "-0'-0". */
const level = (feet: number) => (Math.abs(feet) < 1 / 384 ? 0 : feet);

export function ImportProperties({
  piece,
  nodeName,
  projectId,
  onClose,
  canPlan = true,
  box,
}: {
  /** The piece's drawn box in model feet (z up), when its geometry is loaded. */
  box?: ModelBox | null;
  piece?: ImportedPiece;
  nodeName?: string | null;
  projectId: number;
  onClose?: () => void;
  canPlan?: boolean;
}) {
  const [, navigate] = useLocation();
  return (
    <section
      aria-label="Imported element properties"
      className="space-y-2 rounded-lg border border-[var(--ks-rule)] bg-[var(--ks-paper)] p-3 text-xs text-[var(--ks-ink)] shadow-md"
    >
      <div className="flex items-start justify-between gap-3">
        <h3 className="break-words text-sm font-semibold">
          {piece ? importPieceLabel(piece) : nodeName || "GLB node"}
        </h3>
        {onClose && (
          <Button
            aria-label="Clear imported element selection"
            variant="ghost"
            className="min-h-11 min-w-11"
            onClick={onClose}
          >
            ×
          </Button>
        )}
      </div>
      {!piece ? (
        <p>Visual reference only · {nodeName || "Unnamed node"}</p>
      ) : (
        <>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 break-words">
            {[
              ["Model", piece.importName],
              ["IFC class", piece.ifcType],
              ["Name", piece.name],
              ["Piece / assembly mark", piece.pieceMark],
              ["Profile", piece.profile],
              ["Material", piece.material],
              ["Length", lenText(piece.lengthFt)],
              [
                "Weight",
                piece.weightLb == null
                  ? "Not provided"
                  : fmtTons(piece.weightLb / 2000),
              ],
              ["Storey", piece.storey],
              [
                "Extents",
                box
                  ? [0, 1, 2]
                      .map(i => lenText(box.max[i] - box.min[i]))
                      .join(" × ")
                  : null,
              ],
              [
                "Bottom / top",
                box
                  ? elevText(level(box.min[2])) +
                    " / " +
                    elevText(level(box.max[2]))
                  : null,
              ],
              ["GlobalId", piece.guid],
            ].map(([label, value]) => (
              <div className="contents" key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="min-w-0 break-all">{value || "—"}</dd>
              </div>
            ))}
            <dt className="text-muted-foreground">Centre</dt>
            <dd>
              {piece.centre
                ? piece.centre
                    .map(v => lenText(Math.abs(v)))
                    .map((v, i) => `${piece.centre![i] < 0 ? "−" : ""}${v}`)
                    .join(" / ")
                : "Not provided"}
            </dd>
          </dl>
          {piece.weightLb != null && piece.weightLb > 0 ? (
            <>
              <Button
                className="min-h-11"
                disabled={!canPlan}
                onClick={() => {
                  try {
                    // The job lift page resolves these stable model keys from modelImports.pieces, using the
                    // saved indexed weight AND transformed centre (not the calculator's weight-only handoff).
                    sessionStorage.setItem(
                      MODEL_HANDOFF_KEY,
                      JSON.stringify({ jobId: projectId, keys: [piece.key] })
                    );
                    navigate(`/jobs/${projectId}/lifts`);
                  } catch {
                    toast.error(
                      "Browser storage is unavailable. Select this IFC piece from the lift planner's model-piece list instead."
                    );
                  }
                }}
              >
                Plan a lift
              </Button>
              <p className="text-muted-foreground">
                Uses the saved model weight and centre. Verify the detailer’s
                data and saved placement before lifting.
              </p>
            </>
          ) : (
            <p role="note" className="text-[var(--ks-amber)]">
              No usable weight is provided in the IFC index. A lift weight will
              not be invented; obtain and verify it before planning.
            </p>
          )}
        </>
      )}
    </section>
  );
}
