import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import { ActivityFilters, hasFilter } from "../components/activity/ActivityFilters.tsx";
import { ActivityList } from "../components/activity/ActivityList.tsx";
import { SearchX } from "lucide-react";
import { Button, EmptyState, ErrorState, PageHead, Panel, Skeleton } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { undoActivity, useActivityFiltered } from "../lib/queries.ts";
import { toast } from "../lib/undo.ts";
import type { ActivityFilter, ActivityItem } from "../lib/types.ts";
import { ActivityIcon } from "../components/icons/OwnIcon.tsx";
import "../styles/activity.css";

/** /activity: full activity log with filters, undo and CSV export. */
export function ActivityPage() {
  const qc = useQueryClient();
  const [filter, setFilter] = useState<ActivityFilter>({});
  const key = JSON.stringify(filter);
  const first = useActivityFiltered(filter);
  const [more, setMore] = useState<{ key: string; items: ActivityItem[]; next: number | null | undefined }>({ key, items: [], next: undefined });
  const [loadingMore, setLoadingMore] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [undone, setUndone] = useState<Map<number, string>>(new Map());

  const extra = more.key === key ? more : { key, items: [] as ActivityItem[], next: undefined };
  const cursor = extra.next === undefined ? (first.data?.nextBefore ?? null) : extra.next;
  const items = useMemo(() => {
    const head = first.data?.items ?? [];
    const seen = new Set(head.map((i) => i.id));
    return [...head, ...extra.items.filter((i) => !seen.has(i.id))];
  }, [first.data, extra.items]);

  const change = useCallback((f: ActivityFilter) => setFilter(f), []);

  const loadMore = async () => {
    if (cursor == null) return;
    setLoadingMore(true);
    try {
      const r = await api<{ items: ActivityItem[]; nextBefore: number | null }>("/api/activity", { query: { limit: 50, ...filter, before: cursor } });
      setMore({ key, items: [...extra.items, ...r.items], next: r.nextBefore });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setLoadingMore(false);
    }
  };
  const undo = async (it: ActivityItem) => {
    setBusyId(it.id);
    try {
      const { result } = await undoActivity(it.id);
      setUndone((m) => new Map(m).set(it.id, new Date().toISOString()));
      await qc.invalidateQueries({ queryKey: ["data"] });
      toast(result?.message ?? "Undone.");
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <PageHead title="Activity log" sub="Every change from you, the API and imports. Most can be undone." />
      <Panel className="act-panel">
        <ActivityFilters value={filter} onChange={change} />
        {first.isError && !first.data ? (
          <ErrorState error={first.error} retry={() => void first.refetch()} />
        ) : first.isLoading && !first.data ? (
          <Skeleton rows={8} height={44} gap={4} />
        ) : items.length === 0 ? (
          hasFilter(filter) ? (
            <EmptyState icon={SearchX} title="Nothing matches these filters" action={<Button size="sm" onClick={() => setFilter({})}>Clear filters</Button>}>
              Try a wider date range or a different search.
            </EmptyState>
          ) : (
            <EmptyState icon={ActivityIcon} title="No activity yet">Changes you make, and changes from the API and imports, show up here.</EmptyState>
          )
        ) : (
          <>
            <ActivityList items={items} busyId={busyId} undone={undone} onUndo={(it) => void undo(it)} />
            {cursor != null ? (
              <div className="act-more">
                <Button disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? "Loading…" : "Load more"}</Button>
              </div>
            ) : null}
          </>
        )}
      </Panel>
    </>
  );
}
