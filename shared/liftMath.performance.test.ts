import { performance } from "node:perf_hooks";
import { describe, expect, it } from "vitest";
import { defaultLiftPlanData, type Obstacle } from "./lift";
import { evaluatePlan } from "./liftMath";

// Opt in with LIFT_PERF=1; kept separate from ordinary tests to avoid CI timing noise.
// env -u DATABASE_URL LIFT_PERF=1 npx vitest run shared/liftMath.performance.test.ts
const angle = Math.PI / 180,
  x = 60 * Math.cos(angle),
  y = 60 * Math.sin(angle);
const scenarios: { name: string; obstacles: Obstacle[] }[] = [
  { name: "clean", obstacles: [] },
  {
    name: "three obstacles",
    obstacles: [
      {
        kind: "structure",
        id: "s",
        label: "Building",
        a: { x: 19, y: 19 },
        b: { x: 24, y: 24 },
        height: 20,
      },
      {
        kind: "zone",
        id: "z",
        label: "Zone",
        a: { x: -10, y: 10 },
        b: { x: -5, y: 20 },
      },
      {
        kind: "powerline",
        id: "line",
        label: "Line",
        a: { x: 120, y: -5 },
        b: { x: 120, y: 5 },
        height: 20,
        kv: 50,
      },
    ],
  },
  {
    name: "angular safety reproductions",
    obstacles: [
      {
        kind: "structure",
        id: "s",
        label: "Narrow",
        a: { x: x - 0.05, y: y - 0.05 },
        b: { x: x + 0.05, y: y + 0.05 },
        height: 50,
      },
      {
        kind: "powerline",
        id: "line",
        label: "Near line",
        a: { x: 89.99 * Math.cos(angle), y: 89.99 * Math.sin(angle) },
        b: { x: 90 * Math.cos(angle), y: 90 * Math.sin(angle) },
        height: 20,
        kv: 50,
      },
    ],
  },
];

describe.skipIf(process.env.LIFT_PERF !== "1")(
  "60-lift evaluation timing",
  () => {
    it.each(scenarios)(
      "$name median remains below 30 ms",
      ({ name, obstacles }) => {
        const p = defaultLiftPlanData();
        Object.assign(p.crane, {
          boomLength: 100,
          maxBoomAngle: 90,
          boomFootOffset: 0,
          boomFootHeight: 0,
          deductionsLb: 0,
          upperWorksHeight: 12,
        });
        p.crane.chart = {
          name: "Timing",
          source: "Test",
          configuration: "360",
          demo: false,
          boomLengths: [100],
          radii: [10, 30, 50, 80, 100],
          capacities: [[10000], [10000], [10000], [10000], [10000]],
          notes: "",
        };
        Object.assign(p.lifts[0], {
          pick: { x: 80, y: 0 },
          set: { x: 0, y: 80 },
          setElevation: 0,
          rigging: [],
          loadLb: 1000,
        });
        p.lifts = Array.from({ length: 60 }, (_, i) => ({
          ...structuredClone(p.lifts[0]),
          id: `lift-${i}`,
        }));
        p.obstacles = obstacles;
        for (let i = 0; i < 10; i++) evaluatePlan(p);
        const samples: number[] = [];
        for (let i = 0; i < 40; i++) {
          const start = performance.now();
          evaluatePlan(p);
          samples.push(performance.now() - start);
        }
        samples.sort((a, b) => a - b);
        console.log(
          JSON.stringify({
            scenario: name,
            lifts: 60,
            medianMs: samples[20],
            p95Ms: samples[38],
            minMs: samples[0],
            maxMs: samples[39],
          })
        );
        expect(samples[20]).toBeLessThan(30);
      }
    );
  }
);
