import type { Model } from "../space";
import type { ImportLayer } from "../imports/types";

export type CamView = { v: "top" | "3d" | "fit" | "front" | "side"; n: number };
export type ColorBy = "steel" | "review" | "sequence";
export type ViewerProps = {
  model: Model;
  sel: string | null;
  selected?: string[];
  colorBy?: ColorBy;
  view: CamView | null;
  /** Zoom the camera to one piece; a new `n` repeats the request for the same key. */
  focus?: { key: string; n: number } | null;
  onPick: (key: string | null, additive?: boolean) => void;
  onNoGL: () => void;
  label?: string;
  imports?: ImportLayer[];
  /** piece-mark labels drawn over the model: off (default), marks, or marks with sizes */
  labels?: "off" | "marks" | "marks+size";
  /** Outline the steel's flange, web and plate corners (default on). */
  edges?: boolean;
  /** Measuring mode: clicks place measurement points instead of selecting pieces. */
  measuring?: boolean;
  /** The viewer asks to turn measuring on or off (M key, Escape with no point placed). */
  onMeasuringChange?: (on: boolean) => void;
};

/** Stable, muted colors based on the complete model's sequence order. */
export const SEQUENCE_COLORS = [
  "#6b8eaa",
  "#a88c65",
  "#829c7c",
  "#a18191",
  "#7d91b3",
  "#b08b7b",
  "#759e9b",
  "#9b9870",
  "#8e83a3",
  "#82909c",
];
export const sequenceColor = (sequence: string, sequences: string[]) =>
  sequence
    ? SEQUENCE_COLORS[
        Math.max(0, sequences.indexOf(sequence)) % SEQUENCE_COLORS.length
      ]
    : "#858c93";
