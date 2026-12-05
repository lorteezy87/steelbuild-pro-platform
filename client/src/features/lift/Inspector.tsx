import { confirmAction } from "@/components/ks/confirmAction";
import { useState } from "react";
import type { Lift, LiftPlanData, Obstacle } from "@shared/lift";
import { defaultLift, newLiftId, MAX_LIFTS, MAX_OBSTACLES } from "@shared/lift";
import { evaluatePlan, netLiftWeight } from "@shared/liftMath";
import { useRefData } from "@/lib/ref";
import { fmtTons } from "@/lib/format";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { WeightCalculator } from "@/features/tools/WeightCalculator";
import { ChartEditor } from "./ChartEditor";
import { ChecksList, Num, SelectField, SmallButton, Text } from "./ui";
import type { LiftModelPiece } from "./modelPieces";
import { ModelPiecesList } from "./ModelPiecesList";
function Section({
  title,
  children,
  open,
}: {
  title: string;
  children: React.ReactNode;
  open?: boolean;
}) {
  return (
    <details open={open} className="border-b border-[var(--ks-rule)]">
      <summary className="min-h-12 cursor-pointer px-4 py-3 text-sm font-semibold hover:bg-[var(--ks-surface)]">
        {title}
      </summary>
      <div className="space-y-3 px-4 pb-4">{children}</div>
    </details>
  );
}
export function Inspector({
  plan,
  selected,
  onSelect,
  onChange,
  readOnly,
  result,
  model = [],
  onTogglePiece,
}: {
  plan: LiftPlanData;
  selected?: string;
  onSelect: (id: string) => void;
  onChange: (p: LiftPlanData) => void;
  readOnly?: boolean;
  result: ReturnType<typeof evaluatePlan>;
  model?: LiftModelPiece[];
  onTogglePiece?: (p: LiftModelPiece) => void;
}) {
  const [calculate, setCalculate] = useState(false),
    { ref } = useRefData(),
    c = plan.crane,
    l = plan.lifts.find(l => l.id === selected) ?? plan.lifts[0];
  const crane = (patch: Partial<LiftPlanData["crane"]>) =>
    onChange({ ...plan, crane: { ...c, ...patch } });
  const updateLift = (patch: Partial<Lift>) => {
    if (l)
      onChange({
        ...plan,
        lifts: plan.lifts.map(q => (q.id === l.id ? { ...l, ...patch } : q)),
      });
  };
  const updateObstacle = (id: string, patch: Partial<Obstacle>) =>
    onChange({
      ...plan,
      obstacles: plan.obstacles.map(o =>
        o.id === id ? ({ ...o, ...patch } as Obstacle) : o
      ),
    });
  const addObstacle = (kind: Obstacle["kind"]) => {
    if (plan.obstacles.length >= MAX_OBSTACLES) return;
    const base = {
      id: newLiftId(),
      label:
        kind === "powerline"
          ? "Power line"
          : kind === "structure"
            ? "Structure"
            : "Restricted zone",
      a: { x: c.position.x + 20, y: c.position.y - 10 },
      b: { x: c.position.x + 50, y: c.position.y + 10 },
    };
    const o: Obstacle =
      kind === "powerline"
        ? { ...base, kind, height: 35, kv: 50 }
        : kind === "structure"
          ? { ...base, kind, height: 20 }
          : { ...base, kind };
    onChange({ ...plan, obstacles: [...plan.obstacles, o] });
  };
  const move = (dir: number) => {
    if (!l) return;
    const lifts = [...plan.lifts],
      i = lifts.findIndex(q => q.id === l.id),
      j = i + dir;
    if (j < 0 || j >= lifts.length) return;
    [lifts[i], lifts[j]] = [lifts[j], lifts[i]];
    onChange({ ...plan, lifts });
  };
  return (
    <div>
      <fieldset disabled={readOnly} className="min-w-0">
        <Section title="Lifts and load" open>
          <div className="flex flex-wrap gap-2">
            <SmallButton
              disabled={plan.lifts.length >= MAX_LIFTS}
              onClick={() => {
                const next = defaultLift(`Lift ${plan.lifts.length + 1}`, {
                  pick: { x: c.position.x - 25, y: c.position.y + 20 },
                  set: { x: c.position.x + 30, y: c.position.y + 30 },
                });
                onChange({ ...plan, lifts: [...plan.lifts, next] });
                onSelect(next.id);
              }}
            >
              Add lift
            </SmallButton>
            <SmallButton
              disabled={!l || plan.lifts.length >= MAX_LIFTS}
              onClick={() => {
                if (!l) return;
                const copy = {
                  ...structuredClone(l),
                  id: newLiftId(),
                  name: `Copy of ${l.name}`.slice(0, 160),
                };
                onChange({ ...plan, lifts: [...plan.lifts, copy] });
                onSelect(copy.id);
              }}
            >
              Duplicate
            </SmallButton>
          </div>
          {l && (
            <>
              <SelectField
                label="Selected lift"
                value={l.id}
                onChange={onSelect}
              >
                {plan.lifts.map(q => (
                  <option key={q.id} value={q.id}>
                    {q.name}
                  </option>
                ))}
              </SelectField>
              <div className="flex flex-wrap gap-2">
                <SmallButton
                  disabled={plan.lifts[0]?.id === l.id}
                  onClick={() => move(-1)}
                >
                  Move up
                </SmallButton>
                <SmallButton
                  disabled={plan.lifts.at(-1)?.id === l.id}
                  onClick={() => move(1)}
                >
                  Move down
                </SmallButton>
                <SmallButton
                  onClick={async () => {
                    if (
                      await confirmAction({
                        title: `Delete ${l.name}?`,
                        body: "The lift comes out of this plan. Nothing is removed from the saved plan until it is saved.",
                        confirmLabel: "Delete lift",
                      })
                    )
                      onChange({
                        ...plan,
                        lifts: plan.lifts.filter(q => q.id !== l.id),
                      });
                  }}
                >
                  Delete lift
                </SmallButton>
              </div>
              <Text
                label="Lift name"
                value={l.name}
                onChange={name => updateLift({ name })}
              />
              <ModelPiecesList
                model={model}
                lift={l}
                onToggle={onTogglePiece}
              />
              <div className="grid grid-cols-2 gap-3">
                <Num
                  label={
                    l.loadSource === "model"
                      ? "Net load — piece sum (lb)"
                      : "Net load (lb)"
                  }
                  value={netLiftWeight(l)}
                  min={0}
                  max={10000000}
                  disabled={l.loadSource !== "manual"}
                  onChange={loadLb => {
                    if (l.loadSource === "manual")
                      updateLift({ loadLb: loadLb ?? 0 });
                  }}
                />
                <SelectField
                  label="Load source"
                  value={l.loadSource}
                  onChange={loadSource =>
                    updateLift({
                      loadSource: loadSource as Lift["loadSource"],
                      loadLb:
                        loadSource === "model"
                          ? l.pieces.reduce((sum, p) => sum + (p.lb ?? 0), 0)
                          : netLiftWeight(l),
                    })
                  }
                >
                  <option value="manual">Manual weight</option>
                  <option value="weight_calc">Weight calculator</option>
                  <option value="model">Job model pieces</option>
                </SelectField>
              </div>
              <p className="text-xs text-[var(--ks-muted)]">
                Net load {fmtTons(netLiftWeight(l) / 2000)}. Rigging and crane
                deductions are added separately.
              </p>
              {l.loadSource !== "manual" && (
                <SmallButton
                  onClick={() =>
                    updateLift({
                      loadSource: "manual",
                      loadLb: netLiftWeight(l),
                    })
                  }
                >
                  Switch to manual load
                </SmallButton>
              )}
              <Button
                type="button"
                variant="outline"
                className="min-h-12 w-full"
                onClick={() => setCalculate(true)}
              >
                Calculate weight…
              </Button>
              {l.loadSource === "model" && (
                <p className="text-xs text-[var(--ks-muted)]">
                  Tap job model members in the plan view to select the load.
                  Missing weights block issue; enter a verified piece weight
                  below. Model geometry/elevations are estimates until verified.
                </p>
              )}
              {l.pieces.map((piece, i) => (
                <div
                  key={piece.key}
                  className="space-y-2 rounded border border-[var(--ks-rule)] p-2"
                >
                  <p className="text-xs font-medium">{piece.label}</p>
                  {piece.estimateLb != null && piece.lb == null && (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ks-muted)]">
                      <span>
                        Model estimate{" "}
                        {Math.round(piece.estimateLb).toLocaleString()} lb (size
                        × length from the drawing read, not counted). Enter the
                        verified weight from the shop drawing or ticket.
                      </span>
                      <SmallButton
                        onClick={() => {
                          const pieces = l.pieces.map((p, j) =>
                            j === i ? { ...p, lb: p.estimateLb ?? null } : p
                          );
                          updateLift({
                            pieces,
                            loadLb: pieces.reduce(
                              (sum, p) => sum + (p.lb ?? 0),
                              0
                            ),
                          });
                        }}
                      >
                        I verified it: use{" "}
                        {Math.round(piece.estimateLb).toLocaleString()} lb
                      </SmallButton>
                    </div>
                  )}
                  <div className="flex items-end gap-2">
                    <div className="flex-1">
                      <Num
                        label={`Piece ${i + 1} verified weight (lb)`}
                        value={piece.lb}
                        nullable
                        min={0}
                        max={10000000}
                        onChange={lb => {
                          const pieces = l.pieces.map((p, j) =>
                            j === i ? { ...p, lb } : p
                          );
                          updateLift({
                            pieces,
                            loadLb:
                              l.loadSource === "model"
                                ? pieces.reduce(
                                    (sum, p) => sum + (p.lb ?? 0),
                                    0
                                  )
                                : l.loadLb,
                          });
                        }}
                      />
                    </div>
                    <SmallButton
                      onClick={() => {
                        const pieces = l.pieces.filter((_, j) => j !== i);
                        updateLift({
                          pieces,
                          loadLb:
                            l.loadSource === "model"
                              ? pieces.reduce((sum, p) => sum + (p.lb ?? 0), 0)
                              : l.loadLb,
                        });
                      }}
                    >
                      Remove
                    </SmallButton>
                  </div>
                </div>
              ))}
              <h3 className="text-xs font-semibold">Rigging items</h3>
              {l.rigging.map((r, i) => (
                <div key={r.id} className="grid grid-cols-2 gap-2">
                  <Text
                    label={`Rigging ${i + 1} label`}
                    maxLength={120}
                    value={r.label}
                    onChange={label =>
                      updateLift({
                        rigging: l.rigging.map((q, j) =>
                          i === j ? { ...q, label } : q
                        ),
                      })
                    }
                  />
                  <Num
                    label={`Rigging ${i + 1} weight (lb)`}
                    value={r.lb}
                    min={0}
                    max={10000000}
                    onChange={lb =>
                      updateLift({
                        rigging: l.rigging.map((q, j) =>
                          i === j ? { ...q, lb: lb ?? 0 } : q
                        ),
                      })
                    }
                  />
                  <button
                    type="button"
                    className="min-h-12 text-left text-xs underline"
                    onClick={() =>
                      updateLift({
                        rigging: l.rigging.filter((_, j) => j !== i),
                      })
                    }
                  >
                    Remove rigging item
                  </button>
                </div>
              ))}
              <SmallButton
                disabled={l.rigging.length >= 30}
                onClick={() =>
                  updateLift({
                    rigging: [
                      ...l.rigging,
                      { id: newLiftId(), label: "Rigging", lb: 0 },
                    ],
                  })
                }
              >
                Add rigging item
              </SmallButton>
              <div className="grid grid-cols-2 gap-3">
                {(["pick", "set"] as const).map(k => (
                  <div key={k} className="space-y-2">
                    <h3 className="text-xs font-semibold">
                      {k === "pick" ? "Pick" : "Set"} (ft)
                    </h3>
                    <Num
                      label={`${k} X (ft)`}
                      value={l[k].x}
                      min={-20000}
                      max={20000}
                      onChange={x =>
                        updateLift({ [k]: { ...l[k], x: x ?? 0 } })
                      }
                    />
                    <Num
                      label={`${k} Y (ft)`}
                      value={l[k].y}
                      min={-20000}
                      max={20000}
                      onChange={y =>
                        updateLift({ [k]: { ...l[k], y: y ?? 0 } })
                      }
                    />
                    <Num
                      label={`${k} bottom elevation (ft)`}
                      value={l[k === "pick" ? "pickElevation" : "setElevation"]}
                      min={-20000}
                      max={20000}
                      onChange={v =>
                        updateLift({
                          [k === "pick" ? "pickElevation" : "setElevation"]:
                            v ?? 0,
                        })
                      }
                    />
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Num
                  label="Load height (ft)"
                  value={l.loadHeight}
                  min={0}
                  max={5000}
                  onChange={v => updateLift({ loadHeight: v ?? 0 })}
                />
                <Num
                  label="Rigging height (ft)"
                  value={l.riggingHeight}
                  min={0}
                  max={5000}
                  onChange={v => updateLift({ riggingHeight: v ?? 0 })}
                />
                <Num
                  label="Travel clearance (ft)"
                  value={l.travelClearance}
                  min={0}
                  max={5000}
                  onChange={v => updateLift({ travelClearance: v ?? 0 })}
                />
                <Num
                  label="Boom override (ft; blank = crane)"
                  value={l.boomLength}
                  nullable
                  min={0.01}
                  max={2000}
                  onChange={boomLength => updateLift({ boomLength })}
                />
              </div>
              <SelectField
                label="Swing direction (CCW positive from +X)"
                value={l.swing}
                onChange={swing =>
                  updateLift({ swing: swing as Lift["swing"] })
                }
              >
                <option value="short">Shortest path</option>
                <option value="cw">Clockwise</option>
                <option value="ccw">Counter-clockwise</option>
              </SelectField>
              <Text
                label="Lift notes / procedures"
                value={l.notes}
                maxLength={1000}
                multiline
                onChange={notes => updateLift({ notes })}
              />
            </>
          )}
        </Section>
        <Section title="Crane">
          <Text
            label="Crane label"
            maxLength={120}
            value={c.label}
            onChange={label => crane({ label })}
          />
          <SelectField
            label="Equipment record (optional)"
            value={c.equipmentId?.toString() ?? ""}
            onChange={id => crane({ equipmentId: id ? Number(id) : null })}
          >
            <option value="">No equipment link</option>
            {ref?.equipment.map(e => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </SelectField>
          <div className="grid grid-cols-2 gap-3">
            <Num
              label="Crane X (ft)"
              value={c.position.x}
              min={-20000}
              max={20000}
              onChange={x => crane({ position: { ...c.position, x: x ?? 0 } })}
            />
            <Num
              label="Crane Y (ft)"
              value={c.position.y}
              min={-20000}
              max={20000}
              onChange={y => crane({ position: { ...c.position, y: y ?? 0 } })}
            />
            <Num
              label="Carrier heading (degrees)"
              value={c.heading}
              min={-720}
              max={720}
              onChange={heading => crane({ heading: heading ?? 0 })}
            />
            <Num
              label="Boom length (ft)"
              value={c.boomLength}
              min={0.01}
              max={2000}
              onChange={boomLength => crane({ boomLength: boomLength ?? 0.01 })}
            />
          </div>
          <label className="flex min-h-12 flex-col justify-center gap-1 text-xs">
            Boom length within chart range
            <input
              aria-label="Boom length slider"
              type="range"
              min={c.chart.boomLengths[0]}
              max={c.chart.boomLengths.at(-1)}
              step={0.1}
              value={c.boomLength}
              onChange={e => crane({ boomLength: Number(e.target.value) })}
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <Num
              label="Boom foot height (ft)"
              value={c.boomFootHeight}
              min={0}
              max={5000}
              onChange={v => crane({ boomFootHeight: v ?? 0 })}
            />
            <Num
              label="Foot offset toward load (ft)"
              value={c.boomFootOffset}
              min={-60}
              max={60}
              onChange={v => crane({ boomFootOffset: v ?? 0 })}
            />
            <Num
              label="Tip to hook minimum (ft)"
              value={c.tipToHookMin}
              min={0}
              max={5000}
              onChange={v => crane({ tipToHookMin: v ?? 0 })}
            />
            <Num
              label="Tail swing radius (ft)"
              value={c.tailSwing}
              min={0}
              max={5000}
              onChange={v => crane({ tailSwing: v ?? 0 })}
            />
            <Num
              label="Upper-works height above grade (ft)"
              value={c.upperWorksHeight ?? null}
              nullable
              min={0}
              max={5000}
              onChange={v => crane({ upperWorksHeight: v ?? undefined })}
            />
            <Num
              label="Minimum boom angle (degrees)"
              value={c.minBoomAngle}
              min={0}
              max={90}
              onChange={v => crane({ minBoomAngle: v ?? 0 })}
            />
            <Num
              label="Maximum boom angle (degrees)"
              value={c.maxBoomAngle}
              min={0}
              max={90}
              onChange={v => crane({ maxBoomAngle: v ?? 90 })}
            />
            <Num
              label="Outrigger length (ft)"
              value={c.outriggerSpread.length}
              min={0}
              max={5000}
              onChange={v =>
                crane({
                  outriggerSpread: { ...c.outriggerSpread, length: v ?? 0 },
                })
              }
            />
            <Num
              label="Outrigger width (ft)"
              value={c.outriggerSpread.width}
              min={0}
              max={5000}
              onChange={v =>
                crane({
                  outriggerSpread: { ...c.outriggerSpread, width: v ?? 0 },
                })
              }
            />
            <Num
              label="Chart deductions (lb)"
              value={c.deductionsLb}
              min={0}
              max={10000000}
              onChange={v => crane({ deductionsLb: v ?? 0 })}
            />
          </div>
          <p className="text-xs text-[var(--ks-muted)]">
            Upper-works height is the top of the house, counterweight and cab.
            Required when power lines are present; no height is assumed.
          </p>
          <Text
            label="Deduction notes (hook block, ball, jib…)"
            value={c.deductionNote}
            maxLength={300}
            onChange={deductionNote => crane({ deductionNote })}
          />
        </Section>
        <Section title="Manufacturer load chart">
          <ChartEditor chart={c.chart} onChange={chart => crane({ chart })} />
        </Section>
        <Section title="Structures, power lines and zones">
          <div className="flex flex-wrap gap-2">
            <SmallButton
              disabled={plan.obstacles.length >= MAX_OBSTACLES}
              onClick={() => addObstacle("structure")}
            >
              Add structure
            </SmallButton>
            <SmallButton
              disabled={plan.obstacles.length >= MAX_OBSTACLES}
              onClick={() => addObstacle("powerline")}
            >
              Add power line
            </SmallButton>
            <SmallButton
              disabled={plan.obstacles.length >= MAX_OBSTACLES}
              onClick={() => addObstacle("zone")}
            >
              Add zone
            </SmallButton>
          </div>
          {plan.obstacles.map(o => (
            <div
              key={o.id}
              className="space-y-3 rounded border border-[var(--ks-rule)] p-3"
            >
              <Text
                label={`${o.kind} label`}
                maxLength={120}
                value={o.label}
                onChange={label => updateObstacle(o.id, { label })}
              />
              <div className="grid grid-cols-2 gap-3">
                {(["a", "b"] as const).flatMap(k =>
                  (["x", "y"] as const).map(axis => (
                    <Num
                      key={`${k}${axis}`}
                      label={`${o.label} ${k.toUpperCase()} ${axis.toUpperCase()} (ft)`}
                      value={o[k][axis]}
                      min={-20000}
                      max={20000}
                      onChange={v =>
                        updateObstacle(o.id, {
                          [k]: { ...o[k], [axis]: v ?? 0 },
                        })
                      }
                    />
                  ))
                )}
                {o.kind !== "zone" && (
                  <Num
                    label={`${o.label} height (ft)`}
                    value={o.height}
                    min={0}
                    max={5000}
                    onChange={height =>
                      updateObstacle(o.id, {
                        height: height ?? 0,
                      } as Partial<Obstacle>)
                    }
                  />
                )}
                {o.kind === "powerline" && (
                  <Num
                    label={`${o.label} voltage (kV AC)`}
                    value={o.kv}
                    min={0.01}
                    max={2000}
                    onChange={kv =>
                      updateObstacle(o.id, {
                        kv: kv ?? 0.01,
                      } as Partial<Obstacle>)
                    }
                  />
                )}
              </div>
              <SmallButton
                onClick={async () => {
                  if (
                    await confirmAction({
                      title: `Remove ${o.label}?`,
                      body: "The obstacle comes out of this plan and its clearance checks stop.",
                      confirmLabel: "Remove obstacle",
                    })
                  )
                    onChange({
                      ...plan,
                      obstacles: plan.obstacles.filter(q => q.id !== o.id),
                    });
                }}
              >
                Remove obstacle
              </SmallButton>
            </div>
          ))}
        </Section>
        <Section title="Site: wind and ground bearing">
          <div className="grid grid-cols-2 gap-3">
            {(
              [
                ["windMph", "Measured wind (mph)", 200],
                ["windLimitMph", "Manufacturer wind limit (mph)", 200],
                [
                  "maxOutriggerLoadLb",
                  "Max single outrigger reaction (lb)",
                  10000000,
                ],
                ["matWidthFt", "Mat width (ft)", 5000],
                ["matLengthFt", "Mat length (ft)", 5000],
                [
                  "allowableBearingPsf",
                  "Allowable soil bearing (psf)",
                  1000000,
                ],
              ] as const
            ).map(([key, label, max]) => (
              <Num
                key={key}
                label={label}
                value={plan.site[key]}
                min={0}
                max={max}
                nullable
                onChange={v =>
                  onChange({ ...plan, site: { ...plan.site, [key]: v } })
                }
              />
            ))}
          </div>
          <Text
            label="Ground notes / engineer / geotechnical report"
            multiline
            maxLength={1000}
            value={plan.site.groundNotes}
            onChange={groundNotes =>
              onChange({ ...plan, site: { ...plan.site, groundNotes } })
            }
          />
        </Section>
        <Section title="Crew and critical-lift threshold">
          {(
            [
              ["liftDirector", "Qualified lift director (required to issue)"],
              ["operator", "Operator"],
              ["signalPerson", "Signal person"],
              ["rigger", "Rigger"],
              ["preparedBy", "Prepared by"],
            ] as const
          ).map(([key, label]) => (
            <Text
              key={key}
              label={label}
              maxLength={120}
              value={plan.crew[key]}
              onChange={v =>
                onChange({ ...plan, crew: { ...plan.crew, [key]: v } })
              }
            />
          ))}
          <Num
            label="Critical lift at or above (% of chart)"
            min={1}
            max={100}
            value={plan.criticalPct}
            onChange={criticalPct =>
              onChange({ ...plan, criticalPct: criticalPct ?? 75 })
            }
          />
          <Text
            label="Plan notes"
            multiline
            value={plan.notes}
            maxLength={4000}
            onChange={notes => onChange({ ...plan, notes })}
          />
        </Section>
      </fieldset>
      <Section title="Checks and field review" open>
        <h3 className="text-xs font-semibold">Plan / site</h3>
        <ChecksList checks={result.checks} />
        {plan.lifts.map((q, i) => (
          <div key={q.id}>
            <button
              type="button"
              onClick={() => onSelect(q.id)}
              className="min-h-12 text-left text-sm font-semibold underline"
            >
              {q.name}
            </button>
            <ChecksList checks={result.lifts[i].checks} onFocus={onSelect} />
          </div>
        ))}
      </Section>
      <Dialog open={calculate} onOpenChange={setCalculate}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto bg-[var(--ks-paper)] sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>Calculate lift weight</DialogTitle>
            <DialogDescription>
              Apply the net steel weight to {l?.name}. Rigging and crane
              deductions remain separate.
            </DialogDescription>
          </DialogHeader>
          <WeightCalculator
            compact
            storageKey="sbp.liftWeightCalculator"
            onUse={(lb, label) => {
              if (l && !readOnly)
                updateLift({
                  loadLb: lb,
                  loadSource: "weight_calc",
                  pieces: [],
                  notes:
                    `${l.notes}${l.notes ? "\n" : ""}Calculated load: ${label}`.slice(
                      0,
                      1000
                    ),
                });
              setCalculate(false);
            }}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}
