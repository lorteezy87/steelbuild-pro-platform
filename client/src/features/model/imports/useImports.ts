import { useEffect, useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { errMsg } from "@/lib/format";
import {
  applyImportTransform,
  importPieceFingerprint,
  importPieceKey,
  type ImportedPiece,
  type ImportTransform,
} from "@shared/modelImport";
import {
  cachedImport,
  cacheImport,
  fetchImportFile,
  importCacheScope,
  parseImport,
} from "./load";
import { ImportLoadSession, retainImportRecords } from "./lifecycle";
import { disposeImportDisplay } from "./resources";
import type { ImportLayer, ImportProgress, ParsedImport } from "./types";

export function useImports(projectId: number) {
  const list = trpc.modelImports.list.useQuery({ projectId }, { retry: false });
  const scope = useMemo(() => importCacheScope(), [projectId]);
  const [loaded, setLoaded] = useState<Record<number, ParsedImport>>({});
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [progress, setProgress] = useState<Record<number, ImportProgress>>({});
  const [style, setStyle] = useState<
    Record<
      number,
      {
        opacity?: number;
        xray?: boolean;
        transform?: ImportTransform;
        visible?: boolean;
      }
    >
  >({});
  const [retry, setRetry] = useState(0);
  const rows = list.data?.imports ?? [];
  useEffect(() => () => scope.dispose(), [scope]);
  useEffect(() => {
    const ids = new Set(rows.map(row => row.id));
    scope.reconcile([...ids]);
    setLoaded(old => retainImportRecords(old, ids));
    setErrors(old => retainImportRecords(old, ids));
    setStyle(old => retainImportRecords(old, ids));
    const session = new ImportLoadSession(setProgress),
      signal = session.controller.signal;
    const ready = rows.filter(row => row.status === "ready" && row.visible);
    const work = async () => {
      // Sequential downloads and a shared parser gate bound peak file/WASM/decoder memory, including retries.
      for (const row of ready) {
        if (session.stopped) break;
        const cached = cachedImport(row);
        if (cached) {
          setLoaded(old =>
            old[row.id] === cached ? old : { ...old, [row.id]: cached }
          );
          continue;
        }
        try {
          session.update(row.id, { stage: "reading", percent: 0 });
          const file = await fetchImportFile(row.id, signal);
          const parsed = await parseImport(
            file,
            row.format,
            row.id,
            p => session.update(row.id, p),
            signal
          );
          if (session.stopped) {
            if (parsed.display) disposeImportDisplay(parsed.display);
            break;
          }
          cacheImport(row, parsed);
          setLoaded(old => ({ ...old, [row.id]: parsed }));
          setErrors(old => {
            const n = { ...old };
            delete n[row.id];
            return n;
          });
        } catch (e) {
          if (!session.stopped)
            setErrors(old => ({ ...old, [row.id]: errMsg(e) }));
        } finally {
          session.finish(row.id);
        }
      }
    };
    void work();
    // Also runs on unmount; late worker/decoder callbacks cannot recreate stale progress entries.
    return () => session.cancel();
  }, [list.data, retry, scope]);
  const layers = useMemo<ImportLayer[]>(
    () =>
      rows.flatMap(row => {
        const parsed = cachedImport(row) ?? loaded[row.id];
        return parsed && row.status === "ready"
          ? [
              {
                id: row.id,
                name: row.name,
                parsed,
                transform: style[row.id]?.transform ?? row.transform,
                visible: row.visible,
                opacity: style[row.id]?.opacity ?? 1,
                xray: style[row.id]?.xray ?? false,
              },
            ]
          : [];
      }),
    [list.data, loaded, style]
  );
  const pieces = useMemo<ImportedPiece[]>(() => {
    const seen = new Set<string>();
    // list is newest-first, like the server catalog: duplicate GlobalIds resolve to the newest import.
    return layers.flatMap(layer =>
      layer.parsed.elements.flatMap(el => {
        const key = importPieceKey(el.guid);
        if (seen.has(key)) return [];
        seen.add(key);
        return [
          {
            ...el,
            key,
            fingerprint: importPieceFingerprint(layer.id, el),
            importId: layer.id,
            importName: layer.name,
            centre:
              el.cx != null && el.cy != null && el.cz != null
                ? applyImportTransform(layer.transform, [el.cx, el.cy, el.cz])
                : null,
          },
        ];
      })
    );
  }, [layers]);
  return {
    projectId,
    list,
    rows,
    layers,
    pieces,
    errors,
    progress,
    setStyle: (id: number, patch: NonNullable<(typeof style)[number]>) =>
      setStyle(old => ({ ...old, [id]: { ...old[id], ...patch } })),
    clearPreview: (id: number) =>
      setStyle(old => {
        const next = { ...old };
        if (next[id]) {
          next[id] = { ...next[id] };
          delete next[id].transform;
          delete next[id].visible;
        }
        return next;
      }),
    accept: (row: { id: number; sha256: string }, parsed: ParsedImport) => {
      scope.retain(row.id);
      cacheImport(row, parsed);
      setLoaded(old => ({ ...old, [row.id]: parsed }));
    },
    retry: () => setRetry(n => n + 1),
  };
}
export type ImportsApi = ReturnType<typeof useImports>;
