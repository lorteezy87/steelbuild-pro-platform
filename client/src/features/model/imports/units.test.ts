import { describe, expect, it } from "vitest";
import {
  chooseLength,
  chooseWeight,
  createIfcIndex,
  type IfcLine,
  type IfcReader,
} from "./ifcIndex";
const reader = (lines: Record<number, IfcLine>): IfcReader => ({
  get: id => lines[id] ?? null,
  ids: type =>
    Object.entries(lines)
      .filter(([, l]) => l.type === type)
      .map(([id]) => +id),
  typeName: l => l.type,
});
describe("recorded IFC units and inheritance", () => {
  it.each(["Weight (kg)", "Net_Weight [kg]", "Gross Weight, kg"])(
    "converts normalized %s suffix, ahead of model units",
    name => {
      expect(chooseWeight([{ name, value: 10 }], 1)).toBeCloseTo(22.0462262185);
    }
  );
  it("recognizes punctuated pounds and an explicit quantity unit", () => {
    expect(chooseWeight([{ name: "Weight (lbs)", value: 10 }], 2)).toBe(10);
    expect(
      chooseWeight([{ name: "NetWeight", value: 10, unit: {} }], 1, () => 2)
    ).toBe(20);
    expect(
      chooseWeight([{ name: "NetWeight", value: 10, unit: {} }], 1, () => null)
    ).toBeNull();
  });
  it.each([
    ["Length (mm)", 3048, 10],
    ["Net length [cm]", 304.8, 10],
    ["Overall Length (m)", 3.048, 10],
    ["Length (ft)", 10, 10],
    ["Gross length (in)", 120, 10],
  ])("converts normalized %s without a project unit", (name, value, feet) => {
    expect(chooseLength([{ name, value }], null)).toBeCloseTo(feet);
  });
  it("converts explicit value strings and quantity units; refuses unknown/missing/invalid lengths", () => {
    expect(
      chooseLength([{ name: "Length", value: "3,048 mm" }], 1)
    ).toBeCloseTo(10);
    expect(
      chooseLength([{ name: "Length", value: 3048, unit: {} }], 1, () => 0.001)
    ).toBeCloseTo(10);
    expect(chooseLength([{ name: "Length", value: 10 }], null)).toBeNull();
    expect(chooseLength([{ name: "Length", value: -1 }], 1)).toBeNull();
    expect(
      chooseLength([{ name: "Length", value: 10, unit: {} }], 1, () => null)
    ).toBeNull();
  });
  it("inherits storey/profile/material from parts, but never fabricates assembly weight or mark", () => {
    const lines: Record<number, IfcLine> = {
      1: {
        type: "IFCELEMENTASSEMBLY",
        GlobalId: { value: "0000000000000000000001" },
        Name: "Assembly",
        Tag: "A1",
      },
      2: {
        type: "IFCBEAM",
        GlobalId: "0000000000000000000002",
        Name: "W12X26",
        Tag: "B2",
      },
      3: {
        type: "IFCBEAM",
        GlobalId: "0000000000000000000003",
        Name: "W18X35",
      },
      4: {
        type: "IFCRELAGGREGATES",
        RelatingObject: 1,
        RelatedObjects: [2, 3],
      },
      5: {
        type: "IFCRELCONTAINEDINSPATIALSTRUCTURE",
        RelatedElements: [2],
        RelatingStructure: 6,
      },
      6: { type: "IFCBUILDINGSTOREY", Name: "Level 2" },
      7: {
        type: "IFCRELCONTAINEDINSPATIALSTRUCTURE",
        RelatedElements: [3],
        RelatingStructure: 8,
      },
      8: { type: "IFCBUILDINGSTOREY", Name: "Level 3" },
      9: {
        type: "IFCRELASSOCIATESMATERIAL",
        RelatedObjects: [2],
        RelatingMaterial: 10,
      },
      10: { type: "IFCMATERIAL", Name: "A992" },
    };
    expect(createIfcIndex(reader(lines)).elements[0]).toMatchObject({
      storey: "Level 2",
      profile: "W12X26",
      material: "A992",
      pieceMark: "A1",
      weightLb: null,
    });
    lines[11] = {
      type: "IFCRELCONTAINEDINSPATIALSTRUCTURE",
      RelatedElements: [1],
      RelatingStructure: 8,
    };
    lines[12] = {
      type: "IFCRELASSOCIATESMATERIAL",
      RelatedObjects: [1],
      RelatingMaterial: 13,
    };
    lines[13] = { type: "IFCMATERIAL", Name: "A36" };
    lines[1].Name = "W24X55";
    expect(createIfcIndex(reader(lines)).elements[0]).toMatchObject({
      storey: "Level 3",
      profile: "W24X55",
      material: "A36",
    });
  });
});
