import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import type { z } from "zod";
import {
  dailyReports,
  deliveries,
  documents,
  documentVersions,
  users,
  wfApps,
  wfItems,
} from "../../drizzle/schema";
import type { photoDetails, PhotoSource } from "../../shared/photoDetails";
import { db } from "../db";
import { servedUrl } from "./logItemPhotos";

const DAY_MS = 86_400_000;

/** A camera with a wrong clock must not cost the upload: a time that can't be right is dropped. */
export function cameraTime(iso: string | null | undefined, now = Date.now()) {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t) || t < Date.UTC(2000, 0, 1) || t > now + 2 * DAY_MS)
    return null;
  return new Date(t);
}

/** The document columns for a photo's details. */
export function photoColumns(d: z.output<typeof photoDetails> | undefined) {
  if (!d) return {};
  const placed = d.latitude != null && d.longitude != null;
  return {
    photoLocation: d.location ?? null,
    photoRef: d.ref ?? null,
    photoNote: d.note ?? null,
    takenAt: cameraTime(d.takenAt),
    latitude: placed ? d.latitude : null,
    longitude: placed ? d.longitude : null,
  };
}

/** The newest file of each document. */
const latestVersion = sql`${documentVersions.id} = (select max(v2.id) from document_versions v2 where v2.documentId = ${documents.id})`;
/** When it was taken, or when it was uploaded if the photo does not say. */
const shotAt = sql`coalesce(${documents.takenAt}, ${documentVersions.uploadedAt})`;

const isPhoto = (projectId: number) =>
  and(
    eq(documents.projectId, projectId),
    eq(documents.isDeleted, false),
    sql`${documentVersions.mimeType} like 'image/%'`,
    latestVersion
  );

const SOURCE_ENTITY = {
  daily: "dailyReport",
  log: "logItem",
  delivery: "delivery",
} as const;

export type PhotoFilter = {
  projectId: number;
  search?: string;
  location?: string | null;
  source?: PhotoSource | null;
  /** From this moment, up to but not including `before`: the caller's own day boundaries. */
  since?: Date | null;
  before?: Date | null;
  limit: number;
};

/** Every photo on the job, wherever it was added, newest first. */
export async function listJobPhotos(f: PhotoFilter) {
  const d = await db();
  const conds = [isPhoto(f.projectId)];
  if (f.search) {
    const like = `%${f.search.replace(/[\\%_]/g, "\\$&")}%`;
    conds.push(
      or(
        ...[
          documents.name,
          documents.photoLocation,
          documents.photoRef,
          documents.photoNote,
        ].map(c => sql`${c} like ${like}`)
      )
    );
  }
  if (f.location) conds.push(eq(documents.photoLocation, f.location));
  if (f.source === "job")
    conds.push(
      sql`(${documents.entityType} is null or ${documents.entityType} not in ('dailyReport','logItem','delivery'))`
    );
  else if (f.source)
    conds.push(eq(documents.entityType, SOURCE_ENTITY[f.source]));
  if (f.since) conds.push(gte(shotAt, f.since));
  if (f.before) conds.push(lt(shotAt, f.before));
  const where = and(...conds);
  const [rows, [{ n }]] = await Promise.all([
    d
      .select({ doc: documents, v: documentVersions, uploader: users.name })
      .from(documents)
      .innerJoin(
        documentVersions,
        eq(documentVersions.documentId, documents.id)
      )
      .leftJoin(users, eq(users.id, documentVersions.uploadedBy))
      .where(where)
      .orderBy(desc(shotAt), desc(documents.id))
      .limit(f.limit),
    d
      .select({ n: sql<number>`count(*)` })
      .from(documents)
      .innerJoin(
        documentVersions,
        eq(documentVersions.documentId, documents.id)
      )
      .where(where),
  ]);
  const idsOf = (type: string) => [
    ...new Set(
      rows.flatMap(r =>
        r.doc.entityType === type && r.doc.entityId ? [r.doc.entityId] : []
      )
    ),
  ];
  const [reportIds, itemIds, loadIds] = [
    idsOf("dailyReport"),
    idsOf("logItem"),
    idsOf("delivery"),
  ];
  const [reports, items, loads] = await Promise.all([
    reportIds.length
      ? d
          .select({ id: dailyReports.id, date: dailyReports.reportDate })
          .from(dailyReports)
          .where(inArray(dailyReports.id, reportIds))
      : [],
    itemIds.length
      ? d
          .select({
            id: wfItems.id,
            number: wfItems.number,
            prefix: wfApps.numberPrefix,
            appKey: wfApps.key,
          })
          .from(wfItems)
          .innerJoin(wfApps, eq(wfApps.id, wfItems.appId))
          .where(inArray(wfItems.id, itemIds))
      : [],
    loadIds.length
      ? d
          .select({ id: deliveries.id, load: deliveries.loadNumber })
          .from(deliveries)
          .where(inArray(deliveries.id, loadIds))
      : [],
  ]);
  return {
    total: Number(n),
    photos: rows.map(({ doc, v, uploader }) => {
      const base = `/jobs/${doc.projectId}`;
      const report =
        doc.entityType === "dailyReport" &&
        reports.find(r => r.id === doc.entityId);
      const item =
        doc.entityType === "logItem" && items.find(i => i.id === doc.entityId);
      const load =
        doc.entityType === "delivery" && loads.find(l => l.id === doc.entityId);
      return {
        id: doc.id,
        name: doc.name,
        url: servedUrl(v.fileKey, v.url),
        location: doc.photoLocation,
        ref: doc.photoRef,
        note: doc.photoNote,
        takenAt: doc.takenAt,
        latitude: doc.latitude,
        longitude: doc.longitude,
        uploadedAt: v.uploadedAt,
        uploaderName: uploader,
        /** The record it was added to. */
        source: report
          ? {
              kind: "daily" as const,
              label: report.date,
              link: `${base}/daily/${report.id}`,
            }
          : item
            ? {
                kind: "log" as const,
                label: `${item.prefix}-${String(item.number).padStart(3, "0")}`,
                link: `${base}/logs/${item.appKey}/${item.id}`,
              }
            : load
              ? {
                  kind: "delivery" as const,
                  label: load.load,
                  link: `${base}/deliveries`,
                }
              : null,
      };
    }),
  };
}

/** Locations already used on the job's photos, most used first, so the same place is spelled the same way. */
export async function photoLocations(projectId: number) {
  const d = await db();
  const rows = await d
    .select({ location: documents.photoLocation })
    .from(documents)
    .where(
      and(
        eq(documents.projectId, projectId),
        eq(documents.isDeleted, false),
        isNotNull(documents.photoLocation)
      )
    )
    .groupBy(documents.photoLocation)
    .orderBy(desc(sql`count(*)`), documents.photoLocation)
    .limit(200);
  return rows.flatMap(r => (r.location ? [r.location] : []));
}
