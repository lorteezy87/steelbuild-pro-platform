import {
  IFC_GUID_RE,
  importPieceKey,
  isTrackableIfcType,
  MAX_IMPORT_ELEMENTS,
  METRES_TO_FEET,
  TRACKABLE_IFC_TYPES,
  type ImportElement,
} from "@shared/modelImport";

// web-ifc's generated schema spans IFC2X3/4/4X3. Keep this adapter structural rather than schema-specific.
export type IfcLine = Record<string, any>;
export type IfcReader = {
  get(id: number): IfcLine | null;
  ids(type: string): number[];
  typeName(line: IfcLine): string;
};
export const scalar = (v: any): any =>
  v && typeof v === "object" && "value" in v ? scalar(v.value) : v;
export const text = (v: any): string | null => {
  const s = scalar(v);
  return typeof s === "string" && s.trim() ? s.trim() : null;
};
const number = (v: any): number | null => {
  const n = scalar(v);
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : null;
};
const ref = (v: any): number | null =>
  typeof v?.value === "number" ? v.value : typeof v === "number" ? v : null;
const refs = (v: any): number[] =>
  (Array.isArray(v) ? v : v ? [v] : [])
    .map(ref)
    .filter((n): n is number => n != null);
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
export type PropertyValue = { name: string; value: any; unit?: any };
export function chooseMark(
  tag: any,
  properties: PropertyValue[]
): string | null {
  // Assembly marks outrank generic part tags in shipping assemblies.
  for (const key of [
    "assemblymark",
    "assemblypos",
    "assemblyposition",
    "piecemark",
    "sds2piecemark",
    "partpos",
    "partmark",
    "mark",
  ]) {
    const p = properties.find(p => norm(p.name) === key);
    const value = p && text(p.value);
    if (value) return value.slice(0, 120);
  }
  return text(tag)?.slice(0, 120) ?? null;
}
export function chooseProfile(
  properties: PropertyValue[],
  names: (string | null)[]
): string | null {
  for (const p of properties)
    if (
      [
        "profile",
        "profilename",
        "section",
        "sectionname",
        "sectionprofile",
      ].includes(norm(p.name)) &&
      text(p.value)
    )
      return text(p.value)!.slice(0, 120);
  for (const name of names) {
    if (!name) continue;
    const found =
      /\b((?:W|S|HP|M|C|MC|L|HSS|RHS|SHS|CHS|UB|UC|IPE|HEA|HEB|PL)\s*\d[\d.\sXx×/\-]*)/i.exec(
        name
      );
    if (found) return found[1].trim().slice(0, 120);
  }
  return null;
}
export function chooseWeight(
  properties: PropertyValue[],
  massToLb: number | null,
  unitFactor?: (unit: any) => number | null
): number | null {
  for (const key of [
    "netweight",
    "grossweight",
    "assemblyweight",
    "weight",
    "mass",
  ]) {
    const p = properties.find(
      p => norm(p.name).replace(/(?:lbs?|kg)$/, "") === key
    );
    if (!p) continue;
    const raw = scalar(p.value);
    const explicit =
      typeof raw === "string"
        ? /^\s*([\d,.]+)\s*(kg|lb|lbs|t|tonne)\s*$/i.exec(raw)
        : null;
    const n = explicit ? Number(explicit[1].replace(/,/g, "")) : number(raw);
    const normalizedName = norm(p.name);
    const factor = explicit
      ? /^lb/i.test(explicit[2])
        ? 1
        : /^t/i.test(explicit[2])
          ? 2204.62262185
          : 2.20462262185
      : /lbs?$/.test(normalizedName)
        ? 1
        : /kg$/.test(normalizedName)
          ? 2.20462262185
          : p.unit
            ? (unitFactor?.(p.unit) ?? null)
            : massToLb;
    if (n != null && factor != null && n * factor <= 2_000_000)
      return n * factor;
  }
  return null; // Never infer weight from shape, density or another member.
}
/** Explicit values/name suffixes take precedence over the IFC model's length unit. */
export function chooseLength(
  properties: PropertyValue[],
  lengthToMetres: number | null,
  unitFactor?: (unit: any) => number | null
): number | null {
  const factors: Record<string, number> = {
    mm: 0.001,
    cm: 0.01,
    m: 1,
    ft: 0.3048,
    in: 0.0254,
  };
  for (const key of ["length", "netlength", "grosslength", "overalllength"]) {
    const p = properties.find(
      p => norm(p.name).replace(/(?:mm|cm|ft|in|m)$/, "") === key
    );
    if (!p) continue;
    const raw = scalar(p.value),
      suffix = /(?:mm|cm|ft|in|m)$/.exec(norm(p.name))?.[0];
    const explicit =
      typeof raw === "string"
        ? /^\s*([\d,.]+)\s*(mm|cm|ft|in|m)\s*$/i.exec(raw)
        : null;
    const n = explicit ? Number(explicit[1].replace(/,/g, "")) : number(raw);
    const factor = explicit
      ? factors[explicit[2].toLowerCase()]
      : suffix
        ? factors[suffix]
        : p.unit
          ? (unitFactor?.(p.unit) ?? null)
          : lengthToMetres;
    if (n != null && factor != null && n * factor * METRES_TO_FEET <= 10000)
      return n * factor * METRES_TO_FEET;
  }
  return null;
}
export function resolveAssembly(
  id: number,
  parents: ReadonlyMap<number, number>,
  assemblies: ReadonlySet<number>
): number {
  let current = id,
    unit = id;
  const seen = new Set<number>();
  while (!seen.has(current)) {
    seen.add(current);
    if (assemblies.has(current)) unit = current;
    const parent = parents.get(current);
    if (parent == null) break;
    current = parent;
  }
  return unit;
}
export function unitMultiplier(
  reader: IfcReader,
  value: any,
  kind: "length" | "mass",
  seen = new Set<number>()
): number | null {
  const id = ref(value);
  const line = id != null ? reader.get(id) : value;
  if (!line || (id != null && seen.has(id))) return null;
  if (id != null) seen.add(id);
  const name = text(line.Name)?.toUpperCase() ?? "";
  const prefix: Record<string, number> = {
    MILLI: 0.001,
    CENTI: 0.01,
    DECI: 0.1,
    KILO: 1000,
    MICRO: 0.000001,
  };
  const m = prefix[text(line.Prefix)?.toUpperCase() ?? ""] ?? 1;
  if (name === "METRE" && kind === "length") return m;
  if (name === "GRAM" && kind === "mass") return m * 0.001 * 2.20462262185;
  const conversion =
    line.ConversionFactor && reader.get(ref(line.ConversionFactor)!);
  if (conversion) {
    const factor = number(conversion.ValueComponent);
    const base = unitMultiplier(reader, conversion.UnitComponent, kind, seen);
    return factor != null && base != null ? factor * base : null;
  }
  return null;
}
export function createIfcIndex(reader: IfcReader) {
  const parents = new Map<number, number>();
  for (const id of reader.ids("IFCRELAGGREGATES")) {
    const r = reader.get(id);
    if (r)
      for (const child of refs(r.RelatedObjects)) {
        const parent = ref(r.RelatingObject);
        if (parent != null) parents.set(child, parent);
      }
  }
  const assemblies = new Set(reader.ids("IFCELEMENTASSEMBLY"));
  const candidates = TRACKABLE_IFC_TYPES.flatMap(type => reader.ids(type));
  const units = [
    ...new Set(candidates.map(id => resolveAssembly(id, parents, assemblies))),
  ];
  const parts = new Map<number, number[]>();
  // Map insertion order follows IfcRelAggregates.RelatedObjects, not our class catalog order.
  for (const id of parents.keys()) {
    const unit = resolveAssembly(id, parents, assemblies);
    if (unit !== id && assemblies.has(unit) && !assemblies.has(id)) {
      const children = parts.get(unit) ?? [];
      children.push(id);
      parts.set(unit, children);
    }
  }
  if (units.length > MAX_IMPORT_ELEMENTS)
    throw new Error(
      `Too many trackable IFC units (maximum ${MAX_IMPORT_ELEMENTS.toLocaleString()}).`
    );
  const sets = new Map<number, number[]>(),
    materials = new Map<number, number[]>(),
    containers = new Map<number, number>();
  const link = (map: Map<number, number[]>, id: number, values: number[]) =>
    map.set(id, [...(map.get(id) ?? []), ...values]);
  for (const type of [
    "IFCRELDEFINESBYPROPERTIES",
    "IFCRELDEFINESBYTYPE",
    "IFCRELASSOCIATESMATERIAL",
    "IFCRELCONTAINEDINSPATIALSTRUCTURE",
  ])
    for (const id of reader.ids(type)) {
      const r = reader.get(id);
      if (!r) continue;
      for (const object of refs(r.RelatedObjects ?? r.RelatedElements)) {
        if (type === "IFCRELCONTAINEDINSPATIALSTRUCTURE") {
          const storey = ref(r.RelatingStructure);
          if (storey != null) containers.set(object, storey);
        } else if (type === "IFCRELASSOCIATESMATERIAL")
          link(materials, object, refs(r.RelatingMaterial));
        else if (type === "IFCRELDEFINESBYTYPE") {
          const t = reader.get(ref(r.RelatingType)!);
          if (t) link(sets, object, refs(t.HasPropertySets));
        } else link(sets, object, refs(r.RelatingPropertyDefinition));
      }
    }
  let lengthToMetres: number | null = null,
    massToLb: number | null = null;
  for (const id of reader.ids("IFCUNITASSIGNMENT"))
    for (const u of refs(reader.get(id)?.Units)) {
      const type = text(reader.get(u)?.UnitType);
      if (type === "LENGTHUNIT")
        lengthToMetres = unitMultiplier(reader, u, "length");
      if (type === "MASSUNIT") massToLb = unitMultiplier(reader, u, "mass");
    }
  const keyByExpress = new Map<number, string>();
  const propertiesOf = (id: number): PropertyValue[] => {
    const out: PropertyValue[] = [],
      seen = new Set<number>();
    const walk = (id: number, depth = 0) => {
      if (seen.has(id) || depth > 8) return;
      seen.add(id);
      const l = reader.get(id);
      if (!l) return;
      const name = text(l.Name);
      const value =
        l.NominalValue ??
        l.WeightValue ??
        l.LengthValue ??
        l.MassValue ??
        l.ValueComponent;
      if (name && value != null) out.push({ name, value, unit: l.Unit });
      for (const k of [
        "HasProperties",
        "Quantities",
        "HasQuantities",
        "Properties",
      ])
        for (const child of refs(l[k])) walk(child, depth + 1);
    };
    for (const set of sets.get(id) ?? []) walk(set);
    return out;
  };
  const details = (id: number) => {
    const names: string[] = [],
      materialNames: string[] = [],
      seen = new Set<number>();
    const walk = (id: number, depth = 0) => {
      if (seen.has(id) || depth > 15 || seen.size > 300) return;
      seen.add(id);
      const l = reader.get(id);
      if (!l) return;
      const type = reader.typeName(l);
      const n =
        text(l.ProfileName) ?? (type.includes("PROFILE") ? text(l.Name) : null);
      if (n) names.push(n);
      if (type === "IFCMATERIAL" && text(l.Name))
        materialNames.push(text(l.Name)!);
      // Deliberately do not descend tessellation vertices / topology.
      for (const k of [
        "Material",
        "Materials",
        "MaterialProfiles",
        "ForProfileSet",
        "MaterialLayers",
        "ForLayerSet",
        "Profile",
        "SweptArea",
        "Representation",
        "Representations",
        "Items",
        "MappingSource",
        "MappedRepresentation",
        "FirstOperand",
      ])
        for (const child of refs(l[k])) walk(child, depth + 1);
    };
    for (const m of materials.get(id) ?? []) walk(m);
    walk(id);
    return {
      profile: names[0] ?? null,
      material: materialNames.join(", ").slice(0, 120) || null,
    };
  };
  const storeyOf = (id: number): string | null => {
    const seen = new Set<number>();
    let cur: number | undefined = id;
    while (cur != null && !seen.has(cur)) {
      seen.add(cur);
      const container = containers.get(cur);
      if (container != null) {
        const line = reader.get(container);
        if (line && reader.typeName(line) === "IFCBUILDINGSTOREY")
          return text(line.Name);
        cur = container;
      } else cur = parents.get(cur);
    }
    return null;
  };
  const elements: ImportElement[] = [];
  for (const id of units) {
    const l = reader.get(id);
    if (!l) continue;
    const guid = text(l.GlobalId),
      ifcType = reader.typeName(l);
    if (!guid || !IFC_GUID_RE.test(guid) || !isTrackableIfcType(ifcType))
      continue;
    const props = propertiesOf(id),
      d = details(id),
      name = text(l.Name);
    const childDetails = (parts.get(id) ?? []).map(part => {
      const line = reader.get(part),
        p = propertiesOf(part),
        detail = details(part);
      return {
        profile:
          detail.profile ??
          chooseProfile(p, [text(line?.Name), text(line?.ObjectType)]),
        material:
          detail.material ??
          text(
            p.find(p =>
              ["material", "materialgrade", "grade"].includes(norm(p.name))
            )?.value
          ),
        storey: storeyOf(part),
      };
    });
    const profile =
      d.profile ??
      chooseProfile(props, [name, text(l.ObjectType)]) ??
      childDetails.find(d => d.profile)?.profile ??
      null;
    const material =
      d.material ??
      text(
        props.find(p =>
          ["material", "materialgrade", "grade"].includes(norm(p.name))
        )?.value
      ) ??
      childDetails.find(d => d.material)?.material ??
      null;
    const storey =
      storeyOf(id) ?? childDetails.find(d => d.storey)?.storey ?? null;
    elements.push({
      guid,
      ifcType,
      name,
      pieceMark: chooseMark(l.Tag, props),
      profile,
      material,
      lengthFt: chooseLength(props, lengthToMetres, u =>
        unitMultiplier(reader, u, "length")
      ),
      weightLb: chooseWeight(props, massToLb, u =>
        unitMultiplier(reader, u, "mass")
      ),
      storey,
      cx: null,
      cy: null,
      cz: null,
    });
    keyByExpress.set(id, importPieceKey(guid));
  }
  return {
    elements,
    lengthToMetres,
    massToLb,
    assemblies: assemblies.size,
    keyFor: (id: number) =>
      keyByExpress.get(resolveAssembly(id, parents, assemblies)) ?? null,
  };
}
