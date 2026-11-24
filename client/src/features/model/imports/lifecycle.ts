import { disposeImportDisplay } from "./resources";
import type { ImportProgress, ParsedImport } from "./types";

/** Each effect owns its progress snapshot; cancellation clears it immediately and rejects late callbacks. */
export class ImportLoadSession {
  readonly controller = new AbortController();
  private entries: Record<number, ImportProgress> = {};
  constructor(
    private publish: (entries: Record<number, ImportProgress>) => void
  ) {
    publish({});
  }
  get stopped() {
    return this.controller.signal.aborted;
  }
  update(id: number, progress: ImportProgress) {
    if (this.stopped) return;
    this.entries = { ...this.entries, [id]: progress };
    this.publish(this.entries);
  }
  finish(id: number) {
    if (this.stopped) return;
    const next = { ...this.entries };
    delete next[id];
    this.entries = next;
    this.publish(next);
  }
  cancel() {
    this.controller.abort();
    this.entries = {};
    this.publish({});
  }
}
/** One parser at a time, including uploads/resumes and effect restarts. GLB decoder cancellation may be delayed. */
export class ImportParseGate {
  private tail: Promise<void> = Promise.resolve();
  async run<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    const previous = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>(resolve => {
      release = resolve;
    });
    try {
      await previous;
      if (signal.aborted)
        throw new DOMException("Loading cancelled", "AbortError");
      return await work();
    } finally {
      release();
    }
  }
}
export const parsedCacheKey = (row: { id: number; sha256: string }) =>
  `${row.id}:${row.sha256}`;
/** Cache exists only while an import is in an active hook's job; no accumulating cross-job geometry. */
export class ImportGeometryCache {
  private entries = new Map<string, ParsedImport>();
  private owners = new Map<number, Set<symbol>>();
  get(row: { id: number; sha256: string }) {
    return this.entries.get(parsedCacheKey(row));
  }
  put(row: { id: number; sha256: string }, parsed: ParsedImport) {
    const key = parsedCacheKey(row),
      previous = this.entries.get(key);
    if (previous && previous !== parsed) this.dispose(previous);
    this.entries.set(key, parsed);
  }
  forget(id: number) {
    for (const [key, parsed] of this.entries)
      if (key.startsWith(`${id}:`)) {
        this.dispose(parsed);
        this.entries.delete(key);
      }
  }
  private dispose(parsed: ParsedImport) {
    if (parsed.display) disposeImportDisplay(parsed.display);
  }
  scope() {
    const owner = Symbol("import-view"),
      ids = new Set<number>();
    const retain = (id: number) => {
      ids.add(id);
      const owners = this.owners.get(id) ?? new Set<symbol>();
      owners.add(owner);
      this.owners.set(id, owners);
    };
    const release = (id: number) => {
      ids.delete(id);
      const owners = this.owners.get(id);
      owners?.delete(owner);
      if (!owners?.size) {
        this.owners.delete(id);
        this.forget(id);
      }
    };
    return {
      retain,
      reconcile: (currentIds: readonly number[]) => {
        const next = new Set(currentIds);
        for (const id of ids) if (!next.has(id)) release(id);
        next.forEach(retain);
      },
      dispose: () => {
        [...ids].forEach(release);
      },
    };
  }
}
export function retainImportRecords<T>(
  records: Record<number, T>,
  ids: ReadonlySet<number>
): Record<number, T> {
  return Object.fromEntries(
    Object.entries(records).filter(([id]) => ids.has(Number(id)))
  );
}
