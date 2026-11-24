import { describe, expect, it } from "vitest";
import {
  chooseMark,
  chooseProfile,
  chooseWeight,
  createIfcIndex,
  resolveAssembly,
  unitMultiplier,
  type IfcLine,
  type IfcReader,
} from "./ifcIndex";
const v = (value: unknown) => ({ value });
function reader(lines: Record<number, IfcLine>): IfcReader {
  return {
    get: id => lines[id] ?? null,
    ids: type =>
      Object.entries(lines)
        .filter(([, l]) => l.type === type)
        .map(([id]) => Number(id)),
    typeName: l => l.type,
  };
}
const guid = "0000000000000000000001";
describe("IFC index helpers", () => {
  it("prefers assembly marks over generic tags; accepts Tekla and SDS2 names", () => {
    expect(
      chooseMark(v("PART-3"), [{ name: "ASSEMBLY_POS", value: v("A12") }])
    ).toBe("A12");
    expect(chooseMark(null, [{ name: "Assembly mark", value: "AB-20" }])).toBe(
      "AB-20"
    );
    expect(chooseMark(null, [{ name: "SDS2 piecemark", value: "b12" }])).toBe(
      "b12"
    );
    expect(chooseMark(v("P5"), [])).toBe("P5");
    expect(chooseMark(null, [])).toBeNull();
  });
  it("reads explicit profiles and pragmatic name heuristics", () => {
    expect(
      chooseProfile([{ name: "PROFILE", value: v("W18X35") }], ["beam"])
    ).toBe("W18X35");
    expect(chooseProfile([], ["Beam W12X26"])).toBe("W12X26");
    expect(chooseProfile([], ["HSS6X6X3/8"])).toBe("HSS6X6X3/8");
    expect(chooseProfile([], ["Beam"])).toBeNull();
  });
  it("converts only recorded weights with known units; never invents one", () => {
    expect(
      chooseWeight([{ name: "NetWeight", value: v(100) }], 2.20462262185)
    ).toBeCloseTo(220.462262185);
    expect(chooseWeight([{ name: "GrossWeight", value: "125 lb" }], null)).toBe(
      125
    );
    expect(
      chooseWeight([{ name: "Weight (kg)", value: 10 }], null)
    ).toBeCloseTo(22.0462262185);
    expect(chooseWeight([{ name: "Weight", value: 50 }], null)).toBeNull();
    expect(chooseWeight([{ name: "Volume", value: 2 }], 1)).toBeNull();
    expect(chooseWeight([{ name: "Weight", value: -1 }], 1)).toBeNull();
    expect(chooseWeight([{ name: "Weight", value: Infinity }], 1)).toBeNull();
  });
  it("resolves nested parts to the outer shipping assembly and handles cycles", () => {
    const parents = new Map([
        [3, 2],
        [2, 1],
        [1, 9],
      ]),
      assemblies = new Set([1, 2]);
    expect(resolveAssembly(3, parents, assemblies)).toBe(1);
    expect(resolveAssembly(8, parents, assemblies)).toBe(8);
    expect(
      resolveAssembly(
        3,
        new Map([
          [3, 2],
          [2, 3],
        ]),
        new Set([2])
      )
    ).toBe(2);
  });
  it("extracts assembly properties, mapped child picks, quantity units and storey", () => {
    const r = reader({
      1: {
        type: "IFCELEMENTASSEMBLY",
        GlobalId: v(guid),
        Name: v("Shipping assembly"),
        Tag: v("P1"),
      },
      2: {
        type: "IFCBEAM",
        GlobalId: v("0000000000000000000002"),
        Name: v("W12X26"),
      },
      3: {
        type: "IFCCOLUMN",
        GlobalId: v("0000000000000000000003"),
        Tag: v("C1"),
        Name: v("HSS6X6X3/8"),
      },
      4: {
        type: "IFCRELAGGREGATES",
        RelatedObjects: [v(2)],
        RelatingObject: v(1),
      },
      5: {
        type: "IFCRELDEFINESBYPROPERTIES",
        RelatedObjects: [v(1)],
        RelatingPropertyDefinition: v(6),
      },
      6: { type: "IFCPROPERTYSET", HasProperties: [v(7), v(8)] },
      7: {
        type: "IFCPROPERTYSINGLEVALUE",
        Name: v("ASSEMBLY_POS"),
        NominalValue: v("A-10"),
      },
      8: {
        type: "IFCPROPERTYSINGLEVALUE",
        Name: v("Weight"),
        NominalValue: v(100),
      },
      9: { type: "IFCUNITASSIGNMENT", Units: [v(10), v(11)] },
      10: {
        type: "IFCSIUNIT",
        UnitType: v("MASSUNIT"),
        Name: v("GRAM"),
        Prefix: v("KILO"),
      },
      11: {
        type: "IFCSIUNIT",
        UnitType: v("LENGTHUNIT"),
        Name: v("METRE"),
        Prefix: v("MILLI"),
      },
      12: {
        type: "IFCRELCONTAINEDINSPATIALSTRUCTURE",
        RelatedElements: [v(1)],
        RelatingStructure: v(13),
      },
      13: { type: "IFCBUILDINGSTOREY", Name: v("Level 2") },
      14: {
        type: "IFCRELDEFINESBYPROPERTIES",
        RelatedObjects: [v(1)],
        RelatingPropertyDefinition: v(15),
      },
      15: { type: "IFCELEMENTQUANTITY", Quantities: [v(16)] },
      16: {
        type: "IFCQUANTITYLENGTH",
        Name: v("Length"),
        LengthValue: v(3048),
      },
      17: {
        type: "IFCRELASSOCIATESMATERIAL",
        RelatedObjects: [v(1)],
        RelatingMaterial: v(18),
      },
      18: { type: "IFCMATERIALPROFILESET", MaterialProfiles: [v(19)] },
      19: { type: "IFCMATERIALPROFILE", Profile: v(20), Material: v(21) },
      20: { type: "IFCISHAPEPROFILEDEF", ProfileName: v("W12X26") },
      21: { type: "IFCMATERIAL", Name: v("A992") },
    });
    const out = createIfcIndex(r);
    expect(out.elements).toHaveLength(2);
    expect(out.keyFor(2)).toBe(`ifc:${guid}`);
    expect(out.elements[0]).toMatchObject({
      guid,
      ifcType: "IFCELEMENTASSEMBLY",
      pieceMark: "A-10",
      profile: "W12X26",
      material: "A992",
      storey: "Level 2",
      cx: null,
    });
    expect(out.elements[0].lengthFt).toBeCloseTo(10);
    expect(out.elements[0].weightLb).toBeCloseTo(220.462262185);
    expect(out.elements[1].weightLb).toBeNull();
  });
  it("supports conversion-based imperial units and rejects recursive unit loops", () => {
    const r = reader({
      1: {
        type: "IFCCONVERSIONBASEDUNIT",
        Name: v("FOOT"),
        ConversionFactor: v(2),
      },
      2: { ValueComponent: v(0.3048), UnitComponent: v(3) },
      3: { Name: v("METRE") },
      4: { ConversionFactor: v(5) },
      5: { ValueComponent: v(1), UnitComponent: v(4) },
    });
    expect(unitMultiplier(r, v(1), "length")).toBe(0.3048);
    expect(unitMultiplier(r, v(4), "length")).toBeNull();
  });
});
