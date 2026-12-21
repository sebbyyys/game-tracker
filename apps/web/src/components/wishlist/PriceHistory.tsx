import { useMemo, useState } from "react";
import { Dialog } from "../Dialog.tsx";
import { Skel } from "../ui.tsx";
import { changeTimes, chooseSeries, priceMarks, valueAt } from "./history.ts";
import { PriceChart, Swatch } from "./PriceChart.tsx";
import { formatMinor } from "./price.ts";
import { usePriceHistory, useShownStores, type WishlistItem } from "./queries.ts";

/**
 * The price history for one game: a step line per shown store (or just the best price's store when none are chosen),
 * a legend when there are two or more, and a table view of the same numbers.
 */
export function PriceHistory({ item, height = 200 }: { item: Pick<WishlistItem, "id" | "price" | "priceTargetMinor" | "title">; height?: number }) {
  const q = usePriceHistory(item.id);
  const shown = useShownStores();
  const [view, setView] = useState<"chart" | "table">("chart");
  const plotted = useMemo(() => chooseSeries(q.data?.series ?? [], shown, item.price.store), [q.data, shown, item.price.store]);
  if (q.isPending) return <Skel h={height} r={8} />;
  if (q.isError) return <p className="wl-hist-empty">The price history couldn't be loaded. Try again in a moment.</p>;
  if (plotted.length === 0)
    return (
      <p className="wl-hist-empty">
        {shown.length
          ? "No history for the stores you show yet. It builds up each time prices are checked."
          : "No price history yet. It builds up each time the price is checked, and starts with the last year from IsThereAnyDeal when that's set up."}
      </p>
    );
  const currency = q.data!.currency;
  const marks = priceMarks(item, currency);
  return (
    <div className="wl-hist">
      <div className="wl-hist-bar">
        {plotted.length >= 2 ? (
          <ul className="wl-legend" aria-label="Stores in the graph">
            {plotted.map(({ series, slot }) => (
              <li key={series.store}>
                <Swatch slot={slot} dashed={series.kind === "keyshop"} />
                {series.store}
              </li>
            ))}
          </ul>
        ) : (
          <span className="wl-legend-one">{plotted[0]!.series.store}</span>
        )}
        <div className="wl-seg" role="group" aria-label="Price history view">
          {(["chart", "table"] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>
              {v === "chart" ? "Graph" : "Table"}
            </button>
          ))}
        </div>
      </div>
      {view === "chart" ? (
        <PriceChart plotted={plotted} currency={currency} marks={marks} height={height} />
      ) : (
        <div className="wl-hist-tbl" tabIndex={0} role="region" aria-label="Price history table">
          <table>
            <thead>
              <tr>
                <th scope="col">Date</th>
                {plotted.map(({ series }) => (
                  <th scope="col" key={series.store}>
                    {series.store}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...changeTimes(plotted)].reverse().map((t) => (
                <tr key={t}>
                  <th scope="row">
                    <time dateTime={new Date(t).toISOString()}>{new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</time>
                  </th>
                  {plotted.map(({ series }) => {
                    const v = valueAt(series, t);
                    return <td key={series.store}>{v == null ? <span className="dash">—</span> : formatMinor(v, currency)}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {view === "table" && marks.length ? <p className="wl-hist-marks">{marks.map((m) => `${m.label}.`).join(" ")}</p> : null}
    </div>
  );
}

/** The graph in a dialog, opened from the wishlist row menu. */
export function PriceHistoryDialog({ item, onClose }: { item: WishlistItem; onClose: () => void }) {
  return (
    <Dialog open onClose={onClose} title={`Price history for ${item.title}`} sub="Each line holds its price until the store changes it." width={640}>
      <PriceHistory item={item} height={240} />
    </Dialog>
  );
}
