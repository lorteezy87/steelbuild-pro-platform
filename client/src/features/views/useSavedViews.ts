import { useEffect, useRef, useState } from "react";
import { useSearch } from "wouter";
import { usePrefs } from "@/lib/prefs";
import { trpc } from "@/lib/trpc";
import {
  builtInView,
  normalizeView,
  viewFingerprint,
  type ViewConfig,
} from "@shared/views";
import type { ViewList } from "@shared/prefs";

export function useSavedViews(
  listKey: ViewList,
  options: {
    filters: Record<string, unknown>;
    apply: (config: ViewConfig) => void;
    sort?: ViewConfig["sort"];
    controlledSort?: boolean;
    explicitOpener?: boolean;
  }
) {
  const { prefs, update } = usePrefs();
  const prefQuery = trpc.prefs.get.useQuery(undefined, { staleTime: 60_000 });
  const query = trpc.views.list.useQuery({ listKey }, { staleTime: 30_000 });
  const search = useSearch();
  const skipDefault = useRef(!!search || !!options.explicitOpener);
  const initialized = useRef(false);
  const interacted = useRef(false);
  const latest = useRef(options);
  latest.current = options;
  const [layout, setLayout] = useState<ViewConfig>(() => builtInView(listKey));
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const selected = query.data?.find(v => v.id === selectedId) ?? null;
  const config: ViewConfig = {
    ...layout,
    filters: options.filters,
    ...(options.controlledSort ? { sort: options.sort } : {}),
  };
  const initialFingerprint = useRef(viewFingerprint(listKey, config));
  const defaultId = prefs.defaultViews[listKey];
  function apply(raw: unknown, id: number | null) {
    interacted.current = true;
    const next = normalizeView(listKey, raw);
    setLayout(next);
    setSelectedId(id);
    latest.current.apply(next);
  }
  useEffect(() => {
    if (initialized.current || !query.data || !prefQuery.data) return;
    initialized.current = true;
    if (
      skipDefault.current ||
      interacted.current ||
      viewFingerprint(listKey, config) !== initialFingerprint.current
    )
      return;
    // Read the server snapshot as well: the provider's effect may publish later in this commit.
    const id = prefQuery.data.prefs.defaultViews[listKey];
    const view = query.data.find(v => v.id === id);
    if (view) apply(view.config, view.id);
    // Missing, deleted or no-longer-shared defaults silently retain the built-in state.
  }, [query.data, prefQuery.data, listKey, config]);
  useEffect(() => {
    if (
      selectedId != null &&
      query.data &&
      !query.data.some(v => v.id === selectedId)
    ) {
      const fallback = query.data.find(v => v.id === defaultId);
      apply(fallback?.config ?? builtInView(listKey), fallback?.id ?? null);
    }
  }, [query.data, selectedId, defaultId, listKey]);
  return {
    listKey,
    query,
    config,
    selectedId,
    selected,
    defaultId,
    modified:
      viewFingerprint(listKey, config) !==
      viewFingerprint(listKey, selected?.config ?? builtInView(listKey)),
    select: (id: number | null) => {
      const view = query.data?.find(v => v.id === id);
      apply(view?.config ?? builtInView(listKey), view?.id ?? null);
    },
    accept: (id: number) => {
      interacted.current = true;
      setSelectedId(id);
    },
    setColumns: (columns: string[]) => {
      interacted.current = true;
      setLayout(c => ({ ...c, columns }));
    },
    setFilters: (filters: Record<string, unknown>) => {
      interacted.current = true;
      latest.current.apply({
        ...config,
        filters: { ...config.filters, ...filters },
      });
    },
    setSort: (sort: ViewConfig["sort"]) => {
      interacted.current = true;
      setLayout(c => ({ ...c, sort }));
      latest.current.apply({ ...config, sort });
    },
    setGroup: (groupBy?: string) => {
      interacted.current = true;
      setLayout(c => ({ ...c, groupBy }));
    },
    reset: () => {
      const view = query.data?.find(v => v.id === defaultId);
      apply(view?.config ?? builtInView(listKey), view?.id ?? null);
    },
    setDefault: (id: number | null) =>
      update({ defaultViews: { [listKey]: id } }),
  };
}
export type SavedViewsController = ReturnType<typeof useSavedViews>;
